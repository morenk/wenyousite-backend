import type { Notification, Prisma } from '@prisma/client';
import {
  accessibleThreadWhere,
  visibleThreadOwnerWhere,
  visibleUserWhere,
} from '../access/block-visibility.where';
import { notFound } from '../common/exceptions/business.exception';
import { ErrorCode } from '../common/exceptions/error-codes';
import type { PrismaService } from '../prisma/prisma.service';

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

/** 预估、发送与最终投递共用公开目标和双向可见性条件，避免先按全站人数宣称送达。 */
export async function adminRecipients(
  prisma: PrismaService,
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
