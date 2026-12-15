import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import {
  AuditAction,
  AuditTargetType,
  NotificationCampaignStatus,
  Prisma,
  UserRole,
  SystemNotificationCampaign,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { adminRecipients } from '../notifications/admin-notification';
import { NotificationProducer } from '../notifications/notification.producer';
import { paginate } from '../common/dto/paginated-result';
import { BusinessException, notFound } from '../common/exceptions/business.exception';
import { ErrorCode } from '../common/exceptions/error-codes';
import { AuditService } from '../moderation/audit.service';
import { AdminActor } from '../moderation/admin-policy.service';
import { AdminRequestContext } from '../moderation/moderation.service';
import {
  CreateNotificationCampaignDto,
  NotificationAudienceDto,
  NotificationCampaignQueryDto,
  PreviewNotificationCampaignDto,
} from './dto/notification-campaign.dto';

function conflict(message: string) {
  return new BusinessException(ErrorCode.CONFLICT, message, HttpStatus.CONFLICT);
}

const DISPATCH_BATCH_SIZE = 500;
const DISPATCH_LEASE_MS = 5 * 60_000;
const MAX_DISPATCH_ATTEMPTS = 10;

const INVALID_TARGET = '目标主题帖不可用';
const INVALID_AUDIENCE = '接收范围无效';
const RETRY_MESSAGE = '投递失败，稍后自动重试';
const FAILURE_MESSAGE = '投递失败，请核对发送记录';

function withoutInternalDispatchState(
  campaign: SystemNotificationCampaign & {
    createdBy?: { id: string; username: string };
  },
) {
  // 历史失败记录可能包含原始异常，公开响应仅使用允许展示的提示。
  const failureMessage =
    campaign.failureMessage === INVALID_TARGET || campaign.failureMessage === INVALID_AUDIENCE
      ? campaign.failureMessage
      : campaign.status === 'FAILED'
        ? FAILURE_MESSAGE
        : campaign.status === 'SENDING' && campaign.failureMessage
          ? RETRY_MESSAGE
          : null;
  const {
    id,
    title,
    content,
    status,
    audience,
    scheduledAt,
    startedAt,
    sentAt,
    canceledAt,
    destinationType,
    destinationId,
    recipientCount,
    estimatedCount,
    createdAt,
    createdById,
    updatedAt,
    createdBy,
  } = campaign;
  return {
    id,
    title,
    content,
    status,
    audience,
    scheduledAt,
    startedAt,
    sentAt,
    canceledAt,
    destinationType,
    destinationId,
    recipientCount,
    estimatedCount,
    createdAt,
    createdById,
    updatedAt,
    createdBy,
    failureMessage,
  };
}

function audienceWhere(audience: NotificationAudienceDto): Prisma.UserWhereInput {
  if (
    !audience ||
    typeof audience !== 'object' ||
    Array.isArray(audience) ||
    Object.keys(audience).some((key) => key !== 'roles') ||
    (audience.roles !== undefined &&
      (!Array.isArray(audience.roles) ||
        !audience.roles.length ||
        audience.roles.some((role) => !Object.values(UserRole).includes(role))))
  ) {
    throw new BusinessException(ErrorCode.BAD_REQUEST, INVALID_AUDIENCE);
  }
  return audience.roles ? { role: { in: audience.roles } } : {};
}

function resolveDestination(type?: string | null, id?: string | null): string | undefined {
  if (type == null && id == null) return undefined;
  if (type !== 'THREAD' || !id)
    throw new BusinessException(ErrorCode.THREAD_NOT_FOUND, INVALID_TARGET);
  return id;
}

@Injectable()
export class NotificationCampaignService {
  private readonly logger = new Logger(NotificationCampaignService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationProducer,
    private readonly audit: AuditService,
  ) {}

  async preview(dto: PreviewNotificationCampaignDto = {}, actorId?: string) {
    const { where, thread } = await adminRecipients(
      this.prisma,
      audienceWhere({ roles: dto.roles }),
      resolveDestination(dto.destinationType, dto.destinationId),
      actorId,
    );
    return {
      recipientCount: await this.prisma.user.count({ where }),
      ...(thread ? { thread } : {}),
    };
  }

  async create(
    actor: AdminActor,
    dto: CreateNotificationCampaignDto,
    context: AdminRequestContext,
  ) {
    const scheduledAt = new Date(dto.scheduledAt);
    if (!Number.isFinite(scheduledAt.getTime()) || scheduledAt < new Date(Date.now() - 60_000)) {
      throw new BusinessException(ErrorCode.BAD_REQUEST, '发送时间不能早于当前时间');
    }
    const audience = dto.audience === undefined ? {} : dto.audience;
    const { where } = await adminRecipients(
      this.prisma,
      audienceWhere(audience),
      resolveDestination(dto.destinationType, dto.destinationId),
      actor.id,
    );
    const estimatedCount = await this.prisma.user.count({ where });
    const campaign = await this.prisma.$transaction(async (tx) => {
      const created = await tx.systemNotificationCampaign.create({
        data: {
          createdById: actor.id,
          title: dto.title.trim(),
          content: dto.content.trim(),
          scheduledAt,
          audience: audience as Prisma.InputJsonValue,
          destinationType: dto.destinationType,
          destinationId: dto.destinationId,
          estimatedCount,
        },
      });
      await this.audit.record(
        {
          actorId: actor.id,
          action: AuditAction.NOTIFICATION_CAMPAIGN_SCHEDULED,
          targetType: AuditTargetType.NOTIFICATION_CAMPAIGN,
          targetId: created.id,
          metadata: { scheduledAt: scheduledAt.toISOString(), estimatedCount },
          ...context,
        },
        tx,
      );
      return created;
    });
    return withoutInternalDispatchState(campaign);
  }

  async list(query: NotificationCampaignQueryDto) {
    const take = Math.min(query.limit ?? 20, 50);
    const keyword = query.q?.trim();
    const where: Prisma.SystemNotificationCampaignWhereInput = {
      status: query.status,
      ...(keyword
        ? {
            OR: [
              { title: { contains: keyword, mode: 'insensitive' } },
              { content: { contains: keyword, mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(query.destination === 'THREAD' ? { destinationType: 'THREAD' } : {}),
      ...(query.destination === 'NONE' ? { destinationType: null } : {}),
    };
    const items = await this.prisma.systemNotificationCampaign.findMany({
      where,
      include: { createdBy: { select: { id: true, username: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
      cursor: query.cursor ? { id: query.cursor } : undefined,
      skip: query.cursor ? 1 : 0,
    });
    const hasMore = items.length > take;
    if (hasMore) items.pop();
    return paginate(items.map(withoutInternalDispatchState), {
      cursor: items.at(-1)?.id ?? null,
      hasMore,
    });
  }

  async cancel(id: string, actor: AdminActor, context: AdminRequestContext) {
    const current = await this.prisma.systemNotificationCampaign.findUnique({ where: { id } });
    if (!current) throw notFound(ErrorCode.NOT_FOUND, '通知计划不存在');
    if (current.status !== NotificationCampaignStatus.SCHEDULED) {
      throw conflict('只有待发送的通知计划可以取消');
    }
    await this.prisma.$transaction(async (tx) => {
      const canceled = await tx.systemNotificationCampaign.updateMany({
        where: { id, status: NotificationCampaignStatus.SCHEDULED },
        data: { status: NotificationCampaignStatus.CANCELED, canceledAt: new Date() },
      });
      if (!canceled.count) throw conflict('只有待发送的通知计划可以取消');
      await this.audit.record(
        {
          actorId: actor.id,
          action: AuditAction.NOTIFICATION_CAMPAIGN_CANCELED,
          targetType: AuditTargetType.NOTIFICATION_CAMPAIGN,
          targetId: id,
          ...context,
        },
        tx,
      );
    });
    return { message: '通知计划已取消' };
  }

  @Interval(30_000)
  async dispatchDueCampaigns() {
    const now = new Date();
    const staleBefore = new Date(now.getTime() - DISPATCH_LEASE_MS);
    const due = await this.prisma.systemNotificationCampaign.findMany({
      where: {
        OR: [
          { status: NotificationCampaignStatus.SCHEDULED, scheduledAt: { lte: now } },
          {
            status: NotificationCampaignStatus.SENDING,
            OR: [{ lastAttemptAt: null }, { lastAttemptAt: { lte: staleBefore } }],
          },
        ],
      },
      select: { id: true, status: true, dispatchAttempts: true, lastAttemptAt: true },
      orderBy: [{ scheduledAt: 'asc' }, { id: 'asc' }],
      take: 5,
    });
    for (const snapshot of due) {
      try {
        const campaign = await this.claim(snapshot);
        if (campaign) await this.dispatch(campaign);
      } catch {
        // 禁止记录 Prisma 原始异常，其中可能带有投递正文和收件人信息。
        this.logger.error({ campaignId: snapshot.id }, '站内通知计划状态更新失败');
      }
    }
  }

  private async claim(
    snapshot: Pick<
      SystemNotificationCampaign,
      'id' | 'status' | 'dispatchAttempts' | 'lastAttemptAt'
    >,
  ) {
    const exhausted = snapshot.dispatchAttempts >= MAX_DISPATCH_ATTEMPTS;
    const take = async (tx: Prisma.TransactionClient) => {
      // 包含旧心跳和领取次数，不能覆盖并发取消或其他实例刚续约的记录。
      const now = new Date();
      const [campaign] = await tx.systemNotificationCampaign.updateManyAndReturn({
        where: snapshot,
        data: exhausted
          ? { status: 'FAILED', failureMessage: FAILURE_MESSAGE }
          : {
              status: 'SENDING',
              ...(snapshot.status === 'SCHEDULED' ? { startedAt: now } : {}),
              lastAttemptAt: now,
              dispatchAttempts: { increment: 1 },
              failureMessage: null,
            },
      });
      if (!campaign) return;
      if (snapshot.status === 'SENDING') {
        // 旧执行器连续中断且受众变化时，待确认记录可超过一批。更早的队列版甚至没有批次游标。
        // 仅在续租时按活动索引汇总游标之后的有效事件。计数和末位编号取自同一快照，不重算已确认人数。
        const [confirmed] = await tx.$queryRaw<
          Array<{ userId: string | null; total: number }>
        >(Prisma.sql`
          SELECT MAX(n.user_id) AS "userId", COUNT(*)::int AS total
          FROM notifications n
          WHERE n.campaign_id = ${campaign.id}
            AND n.type = 'system'
            AND n.from_user_id IS NULL AND n.post_id IS NULL
            AND n.moment_id IS NULL AND n.moment_comment_id IS NULL
            AND n.event_key = 'campaign:' || n.campaign_id || ':' || n.user_id
            ${campaign.dispatchCursor ? Prisma.sql`AND n.user_id > ${campaign.dispatchCursor}` : Prisma.empty}
        `);
        const last = confirmed?.userId;
        if (last) {
          await tx.systemNotificationCampaign.update({
            where: { id: campaign.id },
            data: { dispatchCursor: last, recipientCount: { increment: confirmed.total } },
          });
          campaign.dispatchCursor = last;
        }
      }
      if (!exhausted) return campaign;
    };
    return snapshot.status === 'SENDING' ? this.prisma.$transaction(take) : take(this.prisma);
  }

  private async dispatch(campaign: SystemNotificationCampaign) {
    const { id, dispatchAttempts } = campaign;
    const lease = { id, dispatchAttempts, status: NotificationCampaignStatus.SENDING };
    try {
      const threadId = resolveDestination(campaign.destinationType, campaign.destinationId);
      const filters = audienceWhere(campaign.audience as NotificationAudienceDto);
      let cursor = campaign.dispatchCursor;
      while (true) {
        const page = await this.prisma.$transaction(async (tx) => {
          const where = { ...lease, dispatchCursor: cursor };
          // 同一行上的条件更新锁定当前批，过期执行器不能落库，也不能重放用户已删除的消息。
          const held = await tx.systemNotificationCampaign.updateMany({
            where,
            data: { lastAttemptAt: new Date() },
          });
          if (held.count !== 1) return;
          const batch = await this.notifications.stageCampaignBatch(tx, {
            id,
            title: campaign.title,
            content: campaign.content,
            createdById: campaign.createdById,
            filters,
            threadId,
            cursor,
            take: DISPATCH_BATCH_SIZE,
          });
          const now = new Date();
          const progress = await tx.systemNotificationCampaign.updateMany({
            where,
            data: {
              dispatchCursor: batch.cursor,
              recipientCount: { increment: batch.stored.length },
              lastAttemptAt: now,
              failureMessage: null,
              ...(batch.finished ? { status: 'SENT', sentAt: now } : {}),
            },
          });
          if (progress.count !== 1) throw new Error('站务通知投递进度已变更');
          return batch;
        });
        if (!page) return;
        // 提交后才提示设备。入队失败、进程退出均不回退站内收件记录和已确认游标。
        await this.notifications.pushCommitted(page.stored);
        if (page.finished) return;
        cursor = page.cursor;
      }
    } catch (error) {
      const invalid = error instanceof BusinessException;
      const terminal = invalid || dispatchAttempts >= MAX_DISPATCH_ATTEMPTS;
      const failureMessage = invalid
        ? error.errorCode === ErrorCode.THREAD_NOT_FOUND
          ? INVALID_TARGET
          : INVALID_AUDIENCE
        : terminal
          ? FAILURE_MESSAGE
          : RETRY_MESSAGE;
      this.logger.error({ campaignId: id, dispatchAttempts }, failureMessage);
      await this.prisma.systemNotificationCampaign.updateMany({
        where: lease,
        data: {
          ...(terminal ? { status: NotificationCampaignStatus.FAILED } : {}),
          failureMessage,
        },
      });
    }
  }
}
