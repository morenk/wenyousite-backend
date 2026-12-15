import type { Notification, Prisma } from '@prisma/client';
import {
  accessibleThreadWhere,
  visibleThreadOwnerWhere,
  visibleUserWhere,
} from '../access/block-visibility.where';
import { CUID_REGEX } from '../common/decorators/is-cuid.decorator';
import { notFound } from '../common/exceptions/business.exception';
import { ErrorCode } from '../common/exceptions/error-codes';

export type StoredNotification = Pick<Notification, 'id' | 'userId' | 'eventKey'>;

export interface CampaignBatch {
  id: string;
  title: string;
  content: string;
  createdById: string;
  threadId?: string;
  filters: Prisma.UserWhereInput;
  cursor: string | null;
  take: number;
}

export interface DirectBatch {
  recipientIds: string[];
  content: string;
  createdById: string;
  threadId?: string;
  payload?: Record<string, unknown>;
  eventKey: string;
}

export type SystemBatch = CampaignBatch | DirectBatch;

/** 来源以服务端写入的事件键为准。协作者角色变更也是 system，必须保留原来的内容可见性。 */
export function adminNotificationWhere(source?: 'DIRECT'): Prisma.NotificationWhereInput {
  return {
    type: 'system',
    fromUserId: null,
    postId: null,
    momentId: null,
    momentCommentId: null,
    OR: [
      { eventKey: { startsWith: 'system:' } },
      ...(source === 'DIRECT' ? [] : [{ eventKey: { startsWith: 'campaign:' } }]),
    ],
  };
}

export function isAdminNotification(
  notification: Partial<
    Pick<
      Notification,
      'type' | 'fromUserId' | 'eventKey' | 'postId' | 'momentId' | 'momentCommentId'
    >
  >,
): boolean {
  return (
    notification.type === 'system' &&
    !notification.fromUserId &&
    !notification.postId &&
    !notification.momentId &&
    !notification.momentCommentId &&
    Boolean(
      notification.eventKey?.startsWith('system:') ||
      notification.eventKey?.startsWith('campaign:'),
    )
  );
}

const DIRECT_EVENT_UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

/** 仅在用户响应中隐藏旧版即时发送的操作人。数据库和推送队列沿用原始幂等键。 */
export function publicNotificationEventKey(notification: Notification): string {
  const { eventKey, userId } = notification;
  if (!isAdminNotification(notification)) return eventKey;
  const parts = eventKey.split(':');
  if (parts.length !== 4 || parts[0] !== 'system' || parts[3] !== userId) return eventKey;
  if (!CUID_REGEX.test(parts[1]) || !CUID_REGEX.test(userId) || !DIRECT_EVENT_UUID.test(parts[2])) {
    return eventKey;
  }
  return `system:${parts[2]}:${userId}`;
}

/** 预估、发送与最终投递共用公开目标和双向可见性条件，避免先按全站人数宣称送达。 */
export async function adminRecipients(
  prisma: Pick<Prisma.TransactionClient, 'thread'>,
  filters: Prisma.UserWhereInput,
  threadId?: string,
  actorId?: string,
) {
  const users = { ...filters, deletedAt: null };
  if (threadId === undefined) return { where: users };
  const thread =
    threadId &&
    (await prisma.thread.findFirst({
      where: { id: threadId, ...accessibleThreadWhere(), ...visibleThreadOwnerWhere(actorId) },
      select: { id: true, title: true, ownerId: true },
    }));
  if (!thread) throw notFound(ErrorCode.THREAD_NOT_FOUND, '主题帖不存在或不可用');
  return {
    where: { ...users, ...visibleUserWhere(thread.ownerId) },
    thread: { id: thread.id, title: thread.title },
  };
}
