import { adminNotificationWhere, isAdminNotification, publicNotificationEventKey } from './admin-notification';
import { accessibleThreadWhere, visibleUserWhere, visibleThreadOwnerWhere } from '../access/block-visibility.where';
import { Injectable } from '@nestjs/common';
import { ContentRemovalSource, NotificationType, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { beforeRecentCursor, recentCursor } from '../common/recent-cursor';
import { paginate } from '../common/dto/paginated-result';
import { publicUserSummarySelect } from '../common/user-summary';

export const NOTIFICATION_TARGET_STATES = [
  'ACTIVE',
  'CONTENT_DELETED',
  'USER_DEACTIVATED',
  'NO_TARGET',
] as const;
export type NotificationTargetState = (typeof NOTIFICATION_TARGET_STATES)[number];

const CONTENT_NOTIFICATION_TYPES: NotificationType[] = [
  'reply',
  'mention',
  'new_floor',
  'subthread_created',
  'new_post',
  'thread_created',
  'like',
];

function normalizePayload(value: unknown, hideThread = false): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const payload = { ...(value as Record<string, unknown>) };
  for (const key of ['title', 'campaignId']) {
    if (key in payload) {
      const field = payload[key];
      payload[key] = typeof field === 'string' ? field.trim() || null : null;
    }
  }
  if (hideThread) {
    delete payload.threadId;
    delete payload.threadTitle;
    delete payload.subthreadTitle;
  }
  return { ...payload, schemaVersion: 1 };
}

interface LoadedNotificationTarget {
  postId?: string | null;
  threadId?: string | null;
  momentId?: string | null;
  momentCommentId?: string | null;
  fromUserId?: string | null;
  type: string;
  post?: {
    deletedAt: Date | null;
    parentPost?: { deletedAt: Date | null } | null;
    subthread?: { deletedAt: Date | null } | null;
    thread?: { deletedAt: Date | null } | null;
  } | null;
  thread?: { deletedAt: Date | null } | null;
  moment?: { deletedAt: Date | null } | null;
  momentComment?: {
    deletedAt: Date | null;
    parentComment?: {
      deletedAt: Date | null;
      removalSource: ContentRemovalSource | null;
    } | null;
  } | null;
  fromUser?: { deletedAt: Date | null } | null;
}

function notificationTargetState(notification: LoadedNotificationTarget): NotificationTargetState {
  if (notification.momentId) {
    if (!notification.moment || notification.moment.deletedAt) return 'CONTENT_DELETED';
    if (notification.momentCommentId) {
      const comment = notification.momentComment;
      if (
        !comment ||
        comment.deletedAt ||
        (comment.parentComment?.deletedAt &&
          comment.parentComment.removalSource === ContentRemovalSource.ADMIN)
      ) {
        return 'CONTENT_DELETED';
      }
    }
    return 'ACTIVE';
  }

  if (notification.postId) {
    if (
      !notification.post ||
      notification.post.deletedAt ||
      notification.post.parentPost?.deletedAt ||
      notification.post.subthread?.deletedAt ||
      notification.post.thread?.deletedAt
    ) {
      return 'CONTENT_DELETED';
    }
    return 'ACTIVE';
  }

  if (notification.threadId) {
    return notification.thread && !notification.thread.deletedAt ? 'ACTIVE' : 'CONTENT_DELETED';
  }

  if ((notification.type === 'follow' || notification.type === 'tip') && notification.fromUserId) {
    return notification.fromUser?.deletedAt ? 'USER_DEACTIVATED' : 'ACTIVE';
  }

  if (CONTENT_NOTIFICATION_TYPES.includes(notification.type as NotificationType)) {
    return 'CONTENT_DELETED';
  }
  return 'NO_TARGET';
}

function notificationTarget(
  notification: LoadedNotificationTarget,
  state: NotificationTargetState,
) {
  if (state !== 'ACTIVE') {
    return {
      kind: 'none' as const,
      state,
      threadId: null,
      postId: null,
      momentId: null,
      momentCommentId: null,
      userId: null,
    };
  }
  if (notification.momentId) {
    return {
      kind: 'moment' as const,
      state,
      threadId: null,
      postId: null,
      momentId: notification.momentId,
      momentCommentId: notification.momentCommentId ?? null,
      userId: null,
    };
  }
  if (notification.postId) {
    return {
      kind: 'post' as const,
      state,
      threadId: notification.threadId ?? null,
      postId: notification.postId,
      momentId: null,
      momentCommentId: null,
      userId: null,
    };
  }
  if (notification.threadId) {
    return {
      kind: 'thread' as const,
      state,
      threadId: notification.threadId,
      postId: null,
      momentId: null,
      momentCommentId: null,
      userId: null,
    };
  }
  return {
    kind: 'user' as const,
    state,
    threadId: null,
    postId: null,
    momentId: null,
    momentCommentId: null,
    userId: notification.fromUserId ?? null,
  };
}

/** 站内通知服务：保留历史、隔离私密目标，并统一删除态与未读语义。 */
@Injectable()
export class NotificationsService {
  constructor(private prisma: PrismaService) {}

  /** 历史列表保留删除目标，但只允许仍有权获知对应私密主题的用户读取。 */
  private async historyWhere(
    userId: string,
    extra: Prisma.NotificationWhereInput = {},
  ): Promise<Prisma.NotificationWhereInput> {
    // 聚合点赞的历史文案包含多个姓名；整条隐藏，避免在分页后删项或改写历史。
    const hiddenAggregates = await this.prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT n.id FROM notifications n
      WHERE n.user_id = ${userId} AND n.type = 'like' AND EXISTS (
        SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(n.payload->'likers') = 'array'
          THEN n.payload->'likers' ELSE '[]'::jsonb END) liker
        JOIN user_blocks b ON
          (b.blocker_id = ${userId} AND b.blocked_id = liker->>'userId') OR
          (b.blocked_id = ${userId} AND b.blocker_id = liker->>'userId')
      )
    `);
    const user = visibleUserWhere(userId);
    const owner = visibleThreadOwnerWhere(userId);
    return {
      userId,
      AND: [
        extra,
        { id: { notIn: hiddenAggregates.map((row) => row.id) } },
        { OR: [{ fromUserId: null }, { fromUser: user }] },
        { OR: [{ threadId: null }, { thread: owner }, adminNotificationWhere()] },
        { OR: [{ postId: null }, { post: { author: user, thread: owner,
          OR: [{ parentPostId: null }, { parentPost: { author: user } }],
        } }] },
        { OR: [{ momentId: null }, { moment: { author: user } }] },
        { OR: [{ momentCommentId: null }, { momentComment: { author: user,
          OR: [{ parentCommentId: null }, { parentComment: { author: user } }],
        } }] },
        {
          OR: [
            { threadId: null, postId: null },
            // 站务正文独立于跳转目标。目标失效后仍可读，返回时另行剥离不可见的关联信息。
            adminNotificationWhere(),
            { thread: { published: true, visibility: 'PUBLIC' } },
            {
              thread: {
                published: true,
                visibility: 'PRIVATE',
                members: { some: { userId } },
              },
            },
            { thread: { published: false, ownerId: userId } },
            { post: { thread: { published: true, visibility: 'PUBLIC' } } },
            {
              post: {
                thread: {
                  published: true,
                  visibility: 'PRIVATE',
                  members: { some: { userId } },
                },
              },
            },
            { post: { thread: { published: false, ownerId: userId } } },
          ],
        },
      ],
    };
  }

  /** 只有当前仍可导航的目标（以及真正无目标的系统通知）可以计入未读或被标回未读。 */
  private async unreadEligibleWhere(
    userId: string,
    extra: Prisma.NotificationWhereInput = {},
  ): Promise<Prisma.NotificationWhereInput> {
    return {
      AND: [
        await this.historyWhere(userId, extra),
        {
          OR: [
            {
              momentId: { not: null },
              momentCommentId: null,
              moment: { deletedAt: null },
            },
            {
              momentId: { not: null },
              momentCommentId: { not: null },
              moment: { deletedAt: null },
              momentComment: {
                deletedAt: null,
                OR: [
                  { parentCommentId: null },
                  { parentComment: { deletedAt: null } },
                  {
                    parentComment: {
                      deletedAt: { not: null },
                      removalSource: { not: ContentRemovalSource.ADMIN },
                    },
                  },
                ],
              },
            },
            {
              postId: null,
              threadId: { not: null },
              thread: { deletedAt: null },
              OR: [
                { NOT: adminNotificationWhere() },
                { thread: { ...accessibleThreadWhere(), ...visibleThreadOwnerWhere(userId) } },
              ],
            },
            {
              postId: { not: null },
              post: {
                deletedAt: null,
                thread: { deletedAt: null },
                subthread: { deletedAt: null },
                OR: [{ parentPostId: null }, { parentPost: { deletedAt: null } }],
              },
            },
            {
              postId: null,
              threadId: null,
              momentId: null,
              type: { in: ['follow', 'tip'] },
              fromUserId: { not: null },
              fromUser: { deletedAt: null },
            },
            {
              postId: null,
              threadId: null,
              momentId: null,
              type: { in: ['level_up', 'system'] },
            },
          ],
        },
      ],
    };
  }

  /** 获取用户通知列表；删除目标保留为不可跳转、已读的历史记录。 */
  async findAll(userId: string, cursor?: string, limit = 20, types?: string[], unreadOnly = false) {
    const take = Math.min(limit, 50);
    let page = await this.page(userId, cursor, take, types, unreadOnly);
    // 查询后目标仍可能被删除。继续填充直到够一页或确认结束，避免空页锁死加载更多。
    while (unreadOnly && page.items.length < take && page.pagination.hasMore && page.pagination.cursor) {
      const next = await this.page(userId, page.pagination.cursor, take - page.items.length, types, true);
      page = paginate([...page.items, ...next.items], next.pagination);
    }
    return page;
  }

  private async page(userId: string, cursor: string | undefined, take: number,
    types: string[] | undefined, unreadOnly: boolean) {

    const where = unreadOnly
      ? await this.unreadEligibleWhere(userId, { isRead: false })
      : await this.historyWhere(userId);
    if (types && types.length > 0) {
      const aliases = types.flatMap((type): NotificationType[] => {
        if (type === 'new_post') return ['new_post', 'new_floor', 'subthread_created'];
        return Object.values(NotificationType).includes(type as NotificationType)
          ? [type as NotificationType]
          : [];
      });
      where.type = { in: [...new Set(aliases)] };
    }
    const previous = unreadOnly && cursor ? beforeRecentCursor(cursor) : null;
    const notifs = await this.prisma.notification.findMany({
      where: previous ? { AND: [where, previous] } : where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
      cursor: !unreadOnly && cursor ? { id: cursor } : undefined,
      skip: !unreadOnly && cursor ? 1 : 0,
      include: {
        post: {
          select: {
            id: true,
            floorNumber: true,
            parentPostId: true,
            deletedAt: true,
            parentPost: { select: { deletedAt: true } },
            subthread: { select: { deletedAt: true } },
            thread: { select: { deletedAt: true } },
          },
        },
        thread: { select: { id: true, title: true, deletedAt: true } },
        moment: { select: { id: true, title: true, deletedAt: true } },
        momentComment: {
          select: {
            id: true,
            parentCommentId: true,
            deletedAt: true,
            parentComment: { select: { deletedAt: true, removalSource: true } },
          },
        },
        fromUser: { select: publicUserSummarySelect },
      },
    });

    const hasMore = notifs.length > take;
    if (hasMore) notifs.pop();

    const threadIds = notifs.flatMap((item) =>
      isAdminNotification(item) && item.threadId ? [item.threadId] : [],
    );
    const targets = threadIds.length
      ? await this.prisma.thread.findMany({
          where: { id: { in: [...new Set(threadIds)] }, ...accessibleThreadWhere(), ...visibleThreadOwnerWhere(userId) },
          select: { id: true },
        })
      : [];
    const visibleTargets = new Set(targets.map(({ id }) => id));
    const invalidIds: string[] = [];
    const normalizedNotifs = notifs.map((notification) => {
      const normalizedType =
        notification.type === 'new_floor' || notification.type === 'subthread_created'
          ? 'new_post'
          : notification.type;
      const hiddenThread = Boolean(
        isAdminNotification(notification) && notification.threadId && !visibleTargets.has(notification.threadId),
      );
      const state = hiddenThread
        ? 'CONTENT_DELETED'
        : notificationTargetState({ ...notification, type: normalizedType });
      const unavailable = state === 'CONTENT_DELETED' || state === 'USER_DEACTIVATED';
      if (unavailable && !notification.isRead) invalidIds.push(notification.id);
      return {
        ...notification,
        type: normalizedType,
        eventKey: publicNotificationEventKey(notification),
        payload: normalizePayload(notification.payload, hiddenThread),
        thread: hiddenThread ? null : notification.thread,
        post: notification.post
          ? {
              id: notification.post.id,
              floorNumber: notification.post.floorNumber,
              parentPostId: notification.post.parentPostId,
              deletedAt: notification.post.deletedAt,
            }
          : null,
        momentComment: notification.momentComment
          ? {
              id: notification.momentComment.id,
              parentCommentId: notification.momentComment.parentCommentId,
              deletedAt: notification.momentComment.deletedAt,
            }
          : null,
        postId: unavailable ? null : notification.postId,
        threadId: unavailable ? null : notification.threadId,
        momentId: unavailable ? null : notification.momentId,
        momentCommentId: unavailable ? null : notification.momentCommentId,
        fromUserId: state === 'USER_DEACTIVATED' ? null : notification.fromUserId,
        isRead: notification.isRead || unavailable,
        target: notificationTarget({ ...notification, type: normalizedType }, state),
      };
    });

    if (invalidIds.length > 0) {
      await this.prisma.notification.updateMany({
        where: { id: { in: invalidIds }, userId, isRead: false },
        data: { isRead: true },
      });
    }

    const last = notifs.at(-1);
    return paginate(unreadOnly ? normalizedNotifs.filter((item) => !item.isRead) : normalizedNotifs, {
      cursor: unreadOnly ? (hasMore && last ? recentCursor(last) : null) : last?.id ?? null,
      hasMore,
    });
  }

  /** 创建通知 */
  async create(
    userId: string,
    type: NotificationType,
    content: string,
    opts?: {
      postId?: string;
      threadId?: string;
      momentId?: string;
      momentCommentId?: string;
      fromUserId?: string;
    },
  ) {
    return this.prisma.notification.create({
      data: { userId, type, content, ...opts },
    });
  }

  async createMany(
    notifications: {
      userId: string;
      type: NotificationType;
      content: string;
      postId?: string;
      threadId?: string;
      momentId?: string;
      momentCommentId?: string;
      fromUserId?: string;
    }[],
  ) {
    if (notifications.length === 0) return;
    await this.prisma.notification.createMany({ data: notifications });
  }

  async unreadCount(userId: string) {
    return this.prisma.notification.count({
      where: await this.unreadEligibleWhere(userId, { isRead: false }),
    });
  }

  async markAsRead(id: string, userId: string) {
    return this.setReadStatus(id, userId, true);
  }

  async setReadStatus(id: string, userId: string, isRead: boolean) {
    return this.prisma.notification.updateMany({
      where: isRead ? await this.historyWhere(userId, { id }) : await this.unreadEligibleWhere(userId, { id }),
      data: { isRead },
    });
  }

  async markAllAsRead(userId: string) {
    return this.prisma.notification.updateMany({
      where: await this.historyWhere(userId, { isRead: false }),
      data: { isRead: true },
    });
  }

  /** 用户主动删除自己的通知记录仍为硬删除，不影响内容与审计账本。 */
  async remove(id: string, userId: string) {
    return this.prisma.notification.deleteMany({ where: { id, userId } });
  }
}
