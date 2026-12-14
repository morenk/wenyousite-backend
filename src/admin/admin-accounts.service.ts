import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AdminInviteStatus, AuditAction, AuditTargetType, Prisma, UserRole } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import { lockInteractionUsers } from '../access/block-visibility.where';
import { PrismaService } from '../prisma/prisma.service';
import { EmailService } from '../email/email.service';
import { BusinessException, forbidden, notFound } from '../common/exceptions/business.exception';
import { ErrorCode } from '../common/exceptions/error-codes';
import { isUniqueConstraintViolation } from '../common/prisma-errors';
import { AuditService } from '../moderation/audit.service';
import { AdminActor } from '../moderation/admin-policy.service';
import { AdminRequestContext } from '../moderation/moderation.service';

const INVITE_TTL_MS = 24 * 60 * 60 * 1000;

function conflict(code: number, message: string) {
  return new BusinessException(code, message, HttpStatus.CONFLICT);
}

@Injectable()
export class AdminAccountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly email: EmailService,
    private readonly audit: AuditService,
  ) {}

  private hash(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  /** 请求经过守卫后席位可能已移交。锁定参与者并复核当前权限，再处理邀请及会话。 */
  private async lockSupervisor(
    tx: Prisma.TransactionClient,
    actorId: string,
    targets: string[] = [],
  ) {
    await lockInteractionUsers(tx, [actorId, ...targets]);
    const current = await tx.user.findFirst({
      where: { id: actorId, role: UserRole.SUPER_ADMIN, deletedAt: null },
      select: { id: true },
    });
    if (!current) throw forbidden('管理员权限已变更，请重新登录', ErrorCode.ADMIN_REQUIRED);
  }

  async list() {
    const now = new Date();
    const cutoff = new Date(
      now.getTime() - (this.config.get<number>('admin.idleMinutes') ?? 30) * 60000,
    );
    const [accounts, invites] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where: { role: { in: [UserRole.ADMIN, UserRole.SUPER_ADMIN] }, deletedAt: null },
        select: {
          id: true,
          email: true,
          username: true,
          role: true,
          createdAt: true,
          adminSessions: {
            where: {
              revokedAt: null,
              expiresAt: { gt: now },
              OR: [{ rememberDevice: true }, { lastActiveAt: { gte: cutoff } }],
            },
            select: { id: true, lastActiveAt: true, expiresAt: true },
          },
        },
        orderBy: [{ role: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.adminInvite.findMany({
        where: {
          status: AdminInviteStatus.PENDING,
          expiresAt: { gt: now },
          user: { deletedAt: null, role: UserRole.USER },
        },
        select: {
          id: true,
          status: true,
          expiresAt: true,
          createdAt: true,
          user: { select: { id: true, email: true, username: true } },
          invitedBy: { select: { id: true, username: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
    ]);
    return { accounts, invites };
  }

  async invite(actor: AdminActor, userId: string, context: AdminRequestContext) {
    const rawToken = randomBytes(32).toString('base64url');
    const adminEntryUrl = this.config.get<string>('app.adminWebEntryUrl');
    const webUrl = this.config.get<string>('app.webUrl');
    if (!adminEntryUrl && !webUrl) throw new Error('缺少管理员邀请入口地址');
    const inviteUrl = new URL(adminEntryUrl || '/station/invite', webUrl);
    inviteUrl.searchParams.set('token', rawToken);
    const invite = await this.prisma
      .$transaction(async (tx) => {
        await this.lockSupervisor(tx, actor.id, [userId]);
        const target = await tx.user.findUnique({
          where: { id: userId },
          select: { role: true, deletedAt: true },
        });
        if (!target || target.deletedAt) throw notFound(ErrorCode.USER_NOT_FOUND, '用户不存在');
        if (target.role !== UserRole.USER)
          throw conflict(ErrorCode.ADMIN_INVITE_CONFLICT, '该用户已经是管理员');
        const now = new Date();
        // 唯一索引仅允许一条 PENDING。自然到期但从未被打开的邀请也要释放名额。
        await tx.adminInvite.updateMany({
          where: { userId, status: 'PENDING', expiresAt: { lte: now } },
          data: { status: 'EXPIRED' },
        });
        const created = await tx.adminInvite.create({
          data: {
            userId,
            invitedById: actor.id,
            tokenHash: this.hash(rawToken),
            expiresAt: new Date(now.getTime() + INVITE_TTL_MS),
          },
          select: { id: true, expiresAt: true, user: { select: { email: true } } },
        });
        await this.audit.record(
          {
            actorId: actor.id,
            action: AuditAction.ADMIN_INVITED,
            targetType: AuditTargetType.ADMIN_INVITE,
            targetId: created.id,
            metadata: { userId, actorUsername: actor.username },
            ...context,
          },
          tx,
        );
        return created;
      })
      .catch((error: unknown) => {
        if (isUniqueConstraintViolation(error)) {
          throw conflict(ErrorCode.ADMIN_INVITE_CONFLICT, '该用户已有待处理的管理员邀请');
        }
        throw error;
      });
    try {
      await this.email.sendAdminInvite(invite.user.email, inviteUrl.toString());
    } catch {
      await this.prisma.$transaction(async (tx) => {
        const result = await tx.adminInvite.updateMany({
          where: { id: invite.id, status: 'PENDING' },
          data: { status: 'CANCELED', canceledAt: new Date() },
        });
        if (!result.count) return;
        await this.audit.record(
          {
            actorId: actor.id,
            action: AuditAction.ADMIN_INVITE_CANCELED,
            targetType: AuditTargetType.ADMIN_INVITE,
            targetId: invite.id,
            reason: '邀请邮件发送失败',
            ...context,
          },
          tx,
        );
      });
      throw new BusinessException(
        ErrorCode.INTERNAL_ERROR,
        '邀请邮件发送失败，请重试',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    return { id: invite.id, expiresAt: invite.expiresAt };
  }

  async accept(rawToken: string, userId: string) {
    const accepted = await this.prisma.$transaction(async (tx) => {
      await lockInteractionUsers(tx, [userId]);
      const invite = await tx.adminInvite.findUnique({
        where: { tokenHash: this.hash(rawToken) },
        include: { user: { select: { role: true, deletedAt: true } } },
      });
      if (!invite || invite.userId !== userId || invite.status !== AdminInviteStatus.PENDING) {
        throw notFound(ErrorCode.NOT_FOUND, '管理员邀请不存在');
      }
      const now = new Date();
      if (invite.expiresAt <= now) {
        await tx.adminInvite.updateMany({
          where: { id: invite.id, status: 'PENDING', expiresAt: { lte: now } },
          data: { status: 'EXPIRED' },
        });
        // 先提交过期状态，再向客户端返回 409。
        return false;
      }
      if (invite.user.deletedAt || invite.user.role !== UserRole.USER) {
        throw conflict(ErrorCode.ADMIN_INVITE_CONFLICT, '账号状态已变化，无法接受邀请');
      }
      const claimed = await tx.adminInvite.updateMany({
        where: { id: invite.id, status: 'PENDING', expiresAt: { gt: now } },
        data: { status: 'ACCEPTED', acceptedAt: now },
      });
      if (!claimed.count) throw conflict(ErrorCode.ADMIN_INVITE_CONFLICT, '邀请已经处理');
      await this.changeRole(tx, userId, UserRole.USER, UserRole.ADMIN);
      await tx.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: now },
      });
      await this.audit.record(
        {
          actorId: userId,
          action: AuditAction.ADMIN_INVITE_ACCEPTED,
          targetType: AuditTargetType.ADMIN_INVITE,
          targetId: invite.id,
          metadata: { userId },
        },
        tx,
      );
      return true;
    });
    if (!accepted) throw conflict(ErrorCode.ADMIN_INVITE_CONFLICT, '管理员邀请已过期');
    return { message: '邀请已接受，请从站务台重新登录' };
  }

  async cancel(actor: AdminActor, inviteId: string, reason: string, context: AdminRequestContext) {
    await this.prisma.$transaction(async (tx) => {
      await this.lockSupervisor(tx, actor.id);
      const invite = await tx.adminInvite.findUnique({
        where: { id: inviteId },
        select: { status: true },
      });
      if (!invite) throw notFound(ErrorCode.NOT_FOUND, '管理员邀请不存在');
      if (invite.status !== AdminInviteStatus.PENDING)
        throw conflict(ErrorCode.ADMIN_INVITE_CONFLICT, '邀请已经处理');
      const now = new Date();
      const canceled = await tx.adminInvite.updateMany({
        where: { id: inviteId, status: 'PENDING', expiresAt: { gt: now } },
        data: { status: 'CANCELED', canceledAt: now },
      });
      if (!canceled.count) throw conflict(ErrorCode.ADMIN_INVITE_CONFLICT, '邀请已处理或已过期');
      await this.audit.record(
        {
          actorId: actor.id,
          action: AuditAction.ADMIN_INVITE_CANCELED,
          targetType: AuditTargetType.ADMIN_INVITE,
          targetId: inviteId,
          reason: reason.trim(),
          ...context,
        },
        tx,
      );
    });
    return { message: '邀请已取消' };
  }

  private async changeRole(
    tx: Prisma.TransactionClient,
    userId: string,
    from: UserRole,
    to: UserRole,
  ) {
    const changed = await tx.user.updateMany({
      where: { id: userId, role: from, deletedAt: null },
      data: { role: to },
    });
    if (changed.count !== 1) throw conflict(ErrorCode.CONFLICT, '账号状态已变更，请刷新后重试');
  }

  private async requireAdmin(tx: Prisma.TransactionClient, id: string, transfer: boolean) {
    const target = await tx.user.findUnique({
      where: { id },
      select: { role: true, deletedAt: true },
    });
    if (!target || target.deletedAt) throw notFound(ErrorCode.USER_NOT_FOUND, '用户不存在');
    if (target.role !== UserRole.ADMIN) {
      if (transfer) throw conflict(ErrorCode.CONFLICT, '接任人必须已经是普通管理员');
      throw conflict(ErrorCode.ADMIN_INVITE_CONFLICT, '目标不是普通管理员');
    }
  }

  private async revokeSessions(tx: Prisma.TransactionClient, userIds: string[]) {
    const where = { userId: { in: userIds }, revokedAt: null };
    const data = { revokedAt: new Date() };
    await tx.adminSession.updateMany({ where, data });
    await tx.refreshToken.updateMany({ where, data });
  }

  async revoke(actor: AdminActor, userId: string, reason: string, context: AdminRequestContext) {
    if (actor.id === userId)
      throw conflict(ErrorCode.CANNOT_MODERATE_ADMIN, '不能撤销自己的管理员身份');
    await this.prisma.$transaction(async (tx) => {
      await this.lockSupervisor(tx, actor.id, [userId]);
      await this.requireAdmin(tx, userId, false);
      await this.changeRole(tx, userId, UserRole.ADMIN, UserRole.USER);
      await this.revokeSessions(tx, [userId]);
      await this.audit.record(
        {
          actorId: actor.id,
          action: AuditAction.ADMIN_ROLE_REVOKED,
          targetType: AuditTargetType.USER,
          targetId: userId,
          reason: reason.trim(),
          metadata: { actorUsername: actor.username },
          ...context,
        },
        tx,
      );
    });
    return { message: '管理员身份已撤销' };
  }

  async transferSuperAdmin(
    actor: AdminActor,
    targetId: string,
    reason: string,
    context: AdminRequestContext,
  ) {
    if (actor.id === targetId) throw conflict(ErrorCode.CONFLICT, '接任人不能是自己');
    await this.prisma.$transaction(async (tx) => {
      await this.lockSupervisor(tx, actor.id, [targetId]);
      await this.requireAdmin(tx, targetId, true);
      await this.changeRole(tx, actor.id, UserRole.SUPER_ADMIN, UserRole.ADMIN);
      await this.changeRole(tx, targetId, UserRole.ADMIN, UserRole.SUPER_ADMIN);
      await this.revokeSessions(tx, [actor.id, targetId]);
      await this.audit.record(
        {
          actorId: actor.id,
          action: AuditAction.SUPER_ADMIN_TRANSFERRED,
          targetType: AuditTargetType.USER,
          targetId,
          reason: reason.trim(),
          metadata: { previousSuperAdminId: actor.id, newSuperAdminId: targetId },
          ...context,
        },
        tx,
      );
    });
    return { message: '超级管理员已移交，双方需要重新登录站务台' };
  }
}
