import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationProducer } from '../notifications/notification.producer';
import { SendSystemNotificationDto } from './dto/send-system-notification.dto';
import { AuditAction, AuditTargetType, Prisma } from '@prisma/client';
import {
  adminNotificationWhere,
  adminRecipients,
  type DirectBatch,
} from '../notifications/admin-notification';
import { BusinessException } from '../common/exceptions/business.exception';
import { CUID_REGEX } from '../common/decorators/is-cuid.decorator';
import { ErrorCode } from '../common/exceptions/error-codes';
import { AuditService } from '../moderation/audit.service';

/** 管理后台服务：系统通知发送、预览、历史、用户搜索 */
@Injectable()
export class AdminService {
  private readonly logger = new Logger(AdminService.name);
  private readonly BROADCAST_BATCH_SIZE = 500;

  constructor(
    private prisma: PrismaService,
    private notificationProducer: NotificationProducer,
    private audit: AuditService,
  ) {}

  private uniqueRecipientIds(ids: string[]) {
    if (!Array.isArray(ids) || ids.length === 0) {
      throw new BusinessException(ErrorCode.BAD_REQUEST, '请指定收件人');
    }
    if (ids.length > 100) {
      throw new BusinessException(ErrorCode.BAD_REQUEST, '收件人不能超过 100 人');
    }
    return [...new Set(ids)];
  }

  /** 根据 DTO 构建接收者查询条件 */
  buildRecipientWhere(dto: SendSystemNotificationDto) {
    if (dto.recipientIds !== undefined) {
      return { id: { in: this.uniqueRecipientIds(dto.recipientIds) }, deletedAt: null };
    }

    const where: Prisma.UserWhereInput = { deletedAt: null };

    if (dto.conditions) {
      const c = dto.conditions;
      if (c.role !== undefined) {
        if (!c.role?.length) throw new BusinessException(ErrorCode.BAD_REQUEST, '请选择接收角色');
        where.role = { in: c.role };
      }
      if (
        c.createdAfter &&
        c.createdBefore &&
        new Date(c.createdAfter) > new Date(c.createdBefore)
      ) {
        throw new BusinessException(ErrorCode.BAD_REQUEST, '注册时间范围无效');
      }
      const createdAt: Prisma.DateTimeFilter = {};
      if (c.createdAfter) createdAt.gte = new Date(c.createdAfter);
      if (c.createdBefore) createdAt.lte = new Date(c.createdBefore);
      if (c.createdAfter || c.createdBefore) where.createdAt = createdAt;
    }

    return where;
  }

  /** 预览接收者人数（不发送） */
  async previewRecipients(dto: SendSystemNotificationDto, actorId?: string) {
    const { where, thread } = await adminRecipients(
      this.prisma,
      this.buildRecipientWhere(dto),
      dto.threadId,
      actorId,
    );
    const count = await this.prisma.user.count({ where });
    return { recipientCount: count, ...(thread ? { thread } : {}) };
  }

  /** 指定收件人上限为 100。站内通知、审计主体和敏感上下文全部提交后才排队提醒设备。 */
  private async sendDirect(batch: DirectBatch, ip?: string) {
    const { stored, estimatedCount } = await this.prisma.$transaction(async (tx) => {
      const staged = await this.notificationProducer.stageSystemBatch(tx, batch);
      if (staged.estimatedCount) {
        await this.audit.record(
          {
            actorId: batch.createdById,
            action: AuditAction.SYSTEM_NOTIFICATION_SENT,
            targetType: AuditTargetType.SYSTEM_NOTIFICATION,
            metadata: {
              estimatedCount: staged.estimatedCount,
              recipientCount: staged.stored.length,
              conditions: null,
            },
            ip,
          },
          tx,
        );
      }
      return staged;
    });
    if (!estimatedCount) return { recipientCount: 0 };
    await this.notificationProducer.pushCommitted(stored);
    this.logger.log({ recipientCount: stored.length }, '站内通知投递完成');
    return { recipientCount: stored.length, estimatedCount };
  }

  /** 发送系统通知：手动指定 / 条件筛选 / 全站广播，写入审计日志 */
  async sendSystemNotification(dto: SendSystemNotificationDto, adminId: string, ip?: string) {
    const { content, threadId } = dto;
    const payload =
      typeof dto.payload?.title === 'string'
        ? { ...dto.payload, title: dto.payload.title.trim() }
        : dto.payload;
    if (dto.recipientIds !== undefined) {
      return this.sendDirect(
        {
          createdById: adminId,
          recipientIds: this.uniqueRecipientIds(dto.recipientIds),
          content,
          threadId,
          payload,
          eventKey: `system:${randomUUID()}`,
        },
        ip,
      );
    }
    const { where } = await adminRecipients(
      this.prisma,
      this.buildRecipientWhere(dto),
      threadId,
      adminId,
    );

    // 先统计总数用于审计
    const totalCount = await this.prisma.user.count({ where });
    if (totalCount === 0) return { recipientCount: 0 };
    const eventKey = `system:${randomUUID()}`;

    // 分批获取用户 ID，并在每批权威通知完成落库后推进游标
    let cursor: string | undefined;
    let sentCount = 0;
    let hasMore = true;

    while (hasMore) {
      const users = await this.prisma.user.findMany({
        where,
        select: { id: true },
        take: this.BROADCAST_BATCH_SIZE,
        cursor: cursor ? { id: cursor } : undefined,
        skip: cursor ? 1 : 0,
        orderBy: { id: 'asc' },
      });

      if (users.length === 0) {
        hasMore = false;
        break;
      }

      const batchIds = users.map((u) => u.id);
      sentCount += await this.notificationProducer.notify('system', batchIds, content, {
        threadId,
        payload,
        eventKey,
      });

      hasMore = users.length === this.BROADCAST_BATCH_SIZE;
      cursor = users[users.length - 1].id;
    }

    // 审计日志
    await this.audit.record({
      actorId: adminId,
      action: AuditAction.SYSTEM_NOTIFICATION_SENT,
      targetType: AuditTargetType.SYSTEM_NOTIFICATION,
      metadata: {
        estimatedCount: totalCount,
        recipientCount: sentCount,
        conditions: dto.conditions ?? null,
      },
      ip,
    });

    this.logger.log({ recipientCount: sentCount }, '站内通知投递完成');
    return { recipientCount: sentCount, estimatedCount: totalCount };
  }

  /** 系统通知历史（cursor 分页） */
  async getSystemNotificationHistory(cursor?: string, limit = 20, source?: 'DIRECT') {
    const take = Math.min(limit, 50);
    const where = adminNotificationWhere(source);
    const notifications = await this.prisma.notification.findMany({
      where,
      select: {
        id: true,
        userId: true,
        content: true,
        payload: true,
        threadId: true,
        isRead: true,
        createdAt: true,
        user: { select: { id: true, username: true, deletedAt: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
      cursor: cursor ? { id: cursor } : undefined,
      skip: cursor ? 1 : 0,
    });

    const hasMore = notifications.length > take;
    if (hasMore) notifications.pop();

    return {
      ...(source ? { source } : {}),
      data: notifications,
      cursor: notifications.length > 0 ? notifications[notifications.length - 1].id : null,
      hasMore,
    };
  }

  /** 用户搜索（供管理员手动选择接收者） */
  async searchUsers(query: string, limit = 20) {
    const take = Math.min(limit, 50);
    const keyword = query?.trim();
    if (!keyword) throw new BusinessException(ErrorCode.BAD_REQUEST, '请输入查询条件');
    // 将 LIKE 通配符作为普通字符，避免空关键词或单个百分号返回任意用户。
    const escaped = keyword.replace(/[\\%_]/g, '\\$&');
    const users = await this.prisma.user.findMany({
      where: {
        deletedAt: null,
        OR: [
          ...(CUID_REGEX.test(keyword) ? [{ id: keyword }] : []),
          { username: { contains: escaped, mode: 'insensitive' } },
          { email: { contains: escaped, mode: 'insensitive' } },
        ],
      },
      select: {
        id: true,
        username: true,
        email: true,
        role: true,
        createdAt: true,
      },
      take,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return { data: users };
  }
}
