import { visibleUserWhere, visibleThreadOwnerWhere } from '../access/block-visibility.where';
import { ThreadRankingService } from './thread-ranking.service';
import { SMART_SCORE_ZSET } from './thread-smart-score';
import { HttpStatus, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ThreadAccessService } from '../access/thread-access.service';
import { PostingPolicyService } from '../access/posting-policy.service';
import { RedisService } from '../redis/redis.service';
import { CacheService } from '../redis/cache.service';
import { ThreadQueryDto } from './dto/thread-query.dto';
import type { HomeThreadListItemResponseDto } from './dto/thread-list-response.dto';
import { ErrorCode } from '../common/exceptions/error-codes';
import { BusinessException, notFound } from '../common/exceptions/business.exception';
import { PaginatedResult, paginate } from '../common/dto/paginated-result';
import {
  notDeleted,
  countMembersAndPosts,
  attachPlayerCounts,
  authorSelect,
  includeSubthreads,
  mapSubthreadBody,
} from '../common/prisma-helpers';
import {
  resolveThreadListCards,
  threadListCardIncludeFor,
  homeCardIncludeFor,
  resolveHomeCards,
  type ThreadListCardRow,
} from './thread-list-card';
import { threadCategoryInfoSelect, withThreadCategoryInfo } from '../taxonomy/thread-category-info';

const ZSET_BY_SMART = SMART_SCORE_ZSET;
const SMART_SCAN_BATCH_LIMIT = 2048;
const SMART_SCAN_ATTEMPTS = 3;
const threadDetailInclude = (viewerId?: string) => ({
  owner: { select: authorSelect },
  categoryDefinition: { select: threadCategoryInfoSelect },
  ...includeSubthreads(viewerId),
  topicTags: { include: { tag: true } },
  ...countMembersAndPosts(viewerId),
} satisfies Prisma.ThreadInclude);

type PersistedThreadDetail = Prisma.ThreadGetPayload<{
  include: ReturnType<typeof threadDetailInclude>;
}>;

function toThreadDetail(thread: PersistedThreadDetail) {
  return withThreadCategoryInfo({
    ...thread,
    subthreads: mapSubthreadBody(thread.subthreads),
  });
}

type ThreadDetail = ReturnType<typeof toThreadDetail>;

interface CollaboratedThreadsCursor {
  updatedAt: string;
  id: string;
}

function encodeCollaboratedThreadsCursor(thread: { updatedAt: Date; id: string }): string {
  return Buffer.from(
    JSON.stringify({ updatedAt: thread.updatedAt.toISOString(), id: thread.id }),
  ).toString('base64url');
}

function decodeCollaboratedThreadsCursor(cursor: string): CollaboratedThreadsCursor {
  try {
    if (cursor.length === 0 || cursor.length > 512 || !/^[A-Za-z0-9_-]+$/.test(cursor)) {
      throw new Error('invalid encoding');
    }
    const value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown;
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw new Error('invalid shape');
    const { updatedAt, id } = value as Record<string, unknown>;
    if (typeof updatedAt !== 'string' || typeof id !== 'string' || id.length === 0) {
      throw new Error('invalid fields');
    }
    const date = new Date(updatedAt);
    if (Number.isNaN(date.getTime()) || date.toISOString() !== updatedAt) {
      throw new Error('invalid date');
    }
    return { updatedAt, id };
  } catch {
    throw new BusinessException(
      ErrorCode.INVALID_CURSOR,
      '无效的协作主题游标',
      HttpStatus.BAD_REQUEST,
    );
  }
}

/** 主题帖读模型：详情、列表、草稿箱和用户主题聚合查询。 */
@Injectable()
export class ThreadQueryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly threadAccess: ThreadAccessService,
    private readonly redis: RedisService,
    private readonly cache: CacheService,
    private readonly postingPolicy: PostingPolicyService,
    private readonly ranking: ThreadRankingService,
  ) {}

  /** 我的草稿列表（未发布帖） */
  async findDrafts(userId: string) {
    const drafts = await this.prisma.thread.findMany({
      where: { ownerId: userId, published: false, ...notDeleted },
      orderBy: { createdAt: 'desc' },
      include: {
        categoryDefinition: { select: threadCategoryInfoSelect },
        defaultSubthread: { select: { id: true, title: true } },
        topicTags: { include: { tag: true } },
        _count: { select: { subthreads: true, posts: true } },
      },
    });
    return drafts.map(withThreadCategoryInfo);
  }

  /** 详情：主题帖 + 子贴列表。未发布帖仅 owner 可查看 */
  async findById(id: string, userId?: string) {
    // 权限状态可能在缓存 TTL 内由 PUBLIC 变为 PRIVATE，必须先实时校验。
    await this.threadAccess.assertAccessible(id, userId);
    const cacheKey = this.cache.buildKey('thread', id);
    let thread = userId ? null : await this.cache.get<ThreadDetail>(cacheKey);
    const cacheHasCurrentShape = Boolean(thread && 'categoryInfo' in thread);

    // 详情缓存只保存公开且已发布的聚合结果；私密帖和草稿始终实时查询。
    if (
      !cacheHasCurrentShape ||
      !thread?.published ||
      thread.visibility !== 'PUBLIC' ||
      thread.deletedAt
    ) {
      const persistedThread = await this.prisma.thread.findUnique({
        where: { id, ...notDeleted, ...visibleThreadOwnerWhere(userId) },
        include: threadDetailInclude(userId),
      });
      if (!persistedThread) throw notFound(ErrorCode.THREAD_NOT_FOUND, '主题帖不存在');

      // 把子贴的 posts[0]（kind=BODY）映射回 bodyPost 响应字段
      thread = toThreadDetail(persistedThread);
      await attachPlayerCounts(this.prisma, [thread], userId);

      if (!userId && thread.published && thread.visibility === 'PUBLIC') {
        this.cache.set(cacheKey, thread, 30000).catch(() => {});
      }
    }

    // 互动总数不进入正文聚合缓存；一个数据库快照读取真实关系，取消后立即可见。
    const interaction = await this.prisma.thread.findFirst({
      where: { id, ...notDeleted, ...visibleThreadOwnerWhere(userId) },
      select: {
        _count: {
          select: {
            bookmarks: { where: { user: { deletedAt: null } } },
            subscriptions: {
              where: { type: 'THREAD', targetUserId: null, user: { deletedAt: null } },
            },
          },
        },
      },
    });
    if (!interaction) throw notFound(ErrorCode.THREAD_NOT_FOUND, '主题帖不存在');
    const liveThread = {
      ...thread,
      bookmarkCount: interaction._count.bookmarks,
      subscriberCount: interaction._count.subscriptions,
    };

    // 浏览量实时写 Redis，每 10 分钟批量落盘，避免每次详情请求写数据库。
    let responseThread = liveThread;
    if (thread.published) {
      try {
        const viewCount = await this.redis.hincrbyAtLeast(
          `thread:${id}:stats`,
          'views',
          thread.viewCount ?? 0,
          1,
        );
        responseThread = { ...liveThread, viewCount };
      } catch {
        responseThread = { ...liveThread, viewCount: (thread.viewCount ?? 0) + 1 };
      }
    }

    // 登录态附加收藏与点赞状态（浅拷贝返回，不污染共享缓存）
    if (userId) {
      const [bookmark, like, currentMembership] = await Promise.all([
        this.prisma.userBookmark.findUnique({
          where: { userId_threadId: { userId, threadId: id } },
          select: { id: true, folderId: true },
        }),
        this.prisma.threadLike.findUnique({
          where: { threadId_userId: { userId, threadId: id } },
          select: { id: true },
        }),
        this.prisma.threadMember.findUnique({
          where: { threadId_userId: { userId, threadId: id } },
          select: { id: true, userId: true, role: true, playerMarked: true },
        }),
      ]);
      const isOwner = currentMembership?.role === 'OWNER' || responseThread.ownerId === userId;
      const canManageThread = isOwner || currentMembership?.role === 'COLLABORATOR';
      const projectedThread = await this.postingPolicy.attachToThread(
        responseThread,
        userId,
        currentMembership,
      );
      return {
        ...projectedThread,
        isBookmarked: !!bookmark,
        bookmarkId: bookmark?.id ?? null,
        bookmarkFolderId: bookmark?.folderId ?? null,
        isLiked: !!like,
        currentMembership,
        capabilities: {
          isOwner,
          canManageThread,
          canManageMembers: canManageThread,
        },
      };
    }

    const projectedThread = await this.postingPolicy.attachToThread(responseThread);
    return {
      ...projectedThread,
      currentMembership: null,
      capabilities: {
        isOwner: false,
        canManageThread: false,
        canManageMembers: false,
      },
    };
  }

  /** 分区列表：仅返回已发布帖。首页缓存 5 秒防击穿。recommended 排序使用 Redis ZSET */
  async findAll(query: ThreadQueryDto, userId?: string) {
    const sort = query.sort ?? 'recommended';
    const cacheKey = this.cache.buildKey(
      'threads',
      'list',
      `sort:${sort}`,
      `cat:${query.category ?? 'all'}`,
      `status:${query.status ?? 'all'}`,
      `tag:${query.tag ?? 'all'}`,
      `tagId:${query.tagId ?? 'all'}`,
      `filter:${query.filter ?? 'all'}`,
      `limit:${Math.min(query.limit ?? 20, 50)}`,
      'shape:cover-media-v4',
      'policy:active-owner-v1',
    );
    const cacheableFirstPage = !userId && !query.cursor && query.filter !== 'playing';

    // 公开首页尝试缓存命中；playing 是用户私有结果，严禁进入共享缓存。
    if (cacheableFirstPage) {
      const cached = await this.cache.get<PaginatedResult<HomeThreadListItemResponseDto>>(cacheKey);
      if (cached && cached.items.every((item) => Object.hasOwn(item, 'coverMedia'))) {
        return paginate(cached.items, cached.pagination);
      }
    }

    // recommended 排序：ZSET 偏移分页
    if (sort === 'recommended') {
      const result = await this.findAllSmart(query, userId);
      if (cacheableFirstPage) {
        this.cache.set(cacheKey, result, 5000).catch(() => {});
      }
      return result;
    }

    const where: Prisma.ThreadWhereInput = {
      ...notDeleted,
      published: true,
      owner: { deletedAt: null, ...visibleUserWhere(userId) },
    };

    if (query.filter === 'playing') {
      if (!userId) return paginate([], { cursor: null, hasMore: false });
      where.members = {
        some: { userId, playerMarked: true },
      };
      // 参与列表排除自己创建的帖（自建帖在「创建的帖子」中展示）
      where.ownerId = { not: userId };
    } else {
      where.visibility = 'PUBLIC';
    }

    if (query.category) where.category = query.category;
    if (query.status) where.status = query.status;
    if (query.tagId) {
      where.topicTags = { some: { tagId: query.tagId } };
    } else if (query.tag) {
      where.topicTags = {
        some: { tag: { name: { contains: query.tag, mode: 'insensitive' } } },
      };
    }

    const take = Math.min(query.limit ?? 20, 50);
    const orderBy: Prisma.ThreadOrderByWithRelationInput[] = [
      { pinned: 'desc' },
      { createdAt: 'desc' },
    ];

    if (sort === 'active') {
      orderBy[1] = { updatedAt: 'desc' };
    }

    const threads = await this.prisma.thread.findMany({
      where,
      orderBy,
      take: take + 1,
      cursor: query.cursor ? { id: query.cursor } : undefined,
      skip: query.cursor ? 1 : 0,
      include: homeCardIncludeFor(userId),
    });

    const hasMore = threads.length > take;
    if (hasMore) threads.pop();

    await attachPlayerCounts(this.prisma, threads, userId);

    const items = await resolveHomeCards(this.prisma, threads, userId);

    const result = paginate(items, {
      cursor: items.length > 0 ? items[items.length - 1].id : null,
      hasMore,
    });

    // 首页写入缓存 (5 秒)
    if (cacheableFirstPage) {
      this.cache.set(cacheKey, result, 5000).catch(() => {});
    }

    return result;
  }

  /** 推荐游标记录已消费的可见帖数，不是原始 ZSET 下标。 */
  private async findAllSmart(query: ThreadQueryDto, userId?: string) {
    const take = Math.min(query.limit ?? 20, 50);
    // cursor 记录「已消费的可见帖数」，单调累进
    const consumed = query.cursor ? Number(query.cursor) : 0;
    if (query.cursor && (!/^(0|[1-9]\d*)$/.test(query.cursor) || !Number.isSafeInteger(consumed))) {
      throw new BusinessException(
        ErrorCode.INVALID_CURSOR,
        '无效的推荐排序游标',
        HttpStatus.BAD_REQUEST,
      );
    }
    let snapshot = await this.ranking.ensureReady();

    const where: Prisma.ThreadWhereInput = {
      ...notDeleted,
      published: true,
      owner: { deletedAt: null, ...visibleUserWhere(userId) },
    };
    if (query.filter === 'playing') {
      if (!userId) return paginate([], { cursor: null, hasMore: false });
      where.members = { some: { userId, playerMarked: true } };
    } else {
      where.visibility = 'PUBLIC';
    }
    if (query.category) where.category = query.category;
    if (query.status) where.status = query.status;
    if (query.tagId) {
      where.topicTags = { some: { tagId: query.tagId } };
    } else if (query.tag) {
      where.topicTags = {
        some: { tag: { name: { contains: query.tag, mode: 'insensitive' } } },
      };
    }

    const cards = new Map<string, ThreadListCardRow>();
    for (let attempt = 0; attempt < SMART_SCAN_ATTEMPTS; attempt++) {
      if (consumed >= snapshot.size) return paginate([], { cursor: null, hasMore: false });
      const { ids, batches } = await this.smartPageIds(where, snapshot.size, consumed, take);
      if (batches > 1 || ids.length <= take) {
        // 多段读取防止下标漂移，终页还要排除读取长度后扩榜。Redis 调用不持有数据库事务。
        const latest = await this.ranking.ensureReady();
        if (latest.size !== snapshot.size || latest.revision !== snapshot.revision) {
          snapshot = latest;
          cards.clear();
          continue;
        }
      }

      const hasMore = ids.length > take;
      const pageIds = ids.slice(0, take);
      const missing = pageIds.filter((id) => !cards.has(id));
      if (missing.length) {
        const rows = await this.prisma.thread.findMany({
          where: { ...where, id: { in: missing } },
          include: homeCardIncludeFor(userId),
        });
        for (const row of rows) cards.set(row.id, row);
      }
      const page = pageIds.flatMap((id) => cards.get(id) ?? []);
      // 同一楼主的多篇帖子可能一起失效。重新批量核验整页（含已读卡片），不逐条补查。
      if (hasMore && page.length < pageIds.length) continue;
      await attachPlayerCounts(this.prisma, page, userId);
      const items = await resolveHomeCards(this.prisma, page, userId);
      return paginate(items, { cursor: hasMore ? String(consumed + page.length) : null, hasMore });
    }
    throw new ServiceUnavailableException('推荐列表正在恢复，请稍后重试');
  }

  private async smartPageIds(
    where: Prisma.ThreadWhereInput,
    size: number,
    consumed: number,
    take: number,
  ) {
    if (!consumed && size <= take) {
      // 整榜不超过一页时，直接用卡片查询完成可见性筛选。
      return { ids: await this.redis.zrevrange(ZSET_BY_SMART, 0, size - 1), batches: 1 };
    }
    const ids: string[] = [];
    let skip = consumed;
    let start = 0;
    let batches = 0;
    let batchSize = Math.min(consumed + take * 5, SMART_SCAN_BATCH_LIMIT);
    while (start < size && ids.length <= take) {
      const stop = Math.min(start + batchSize, size) - 1;
      const batch = await this.redis.zrevrange(ZSET_BY_SMART, start, stop);
      batches++;
      if (!batch.length) break;
      const matches = await this.prisma.thread.findMany({
        where: { ...where, id: { in: batch } },
        select: { id: true },
      });
      const visible = new Set(matches.map(({ id }) => id));
      for (const id of batch) {
        if (!visible.has(id)) continue;
        if (skip) skip--;
        else ids.push(id);
        if (ids.length > take) break;
      }
      start = stop + 1;
      batchSize = Math.min(batchSize * 2, SMART_SCAN_BATCH_LIMIT);
    }
    return { ids, batches };
  }

  /** 参与帖仅指已被授予玩家身份的帖子；他人只能查看其中的公开帖。 */
  async findByPlayedUser(
    targetId: string,
    viewerId?: string,
    cursor?: string,
    limit = 20,
    visibility?: 'PUBLIC' | 'PRIVATE',
  ) {
    const take = Math.min(limit, 50);
    const isSelf = targetId === viewerId;

    if (!isSelf && visibility === 'PRIVATE') {
      return paginate([], { cursor: null, hasMore: false });
    }

    const threadWhere: Prisma.ThreadWhereInput = { ...notDeleted, published: true, ...visibleThreadOwnerWhere(viewerId) };
    const where: Prisma.ThreadMemberWhereInput = {
      userId: targetId,
      playerMarked: true,
      thread: threadWhere,
    };
    // 参与列表排除自己创建的帖（自建帖在「创建的帖子」中展示）
    threadWhere.ownerId = { not: targetId };

    if (isSelf) {
      if (visibility) threadWhere.visibility = visibility;
    } else {
      threadWhere.visibility = 'PUBLIC';
    }

    const members = await this.prisma.threadMember.findMany({
      where,
      orderBy: { joinedAt: 'desc' },
      take: take + 1,
      cursor: cursor ? { id: cursor } : undefined,
      skip: cursor ? 1 : 0,
      include: {
        thread: {
          include: threadListCardIncludeFor(viewerId),
        },
      },
    });

    const hasMore = members.length > take;
    if (hasMore) members.pop();

    const playedThreads = members.map((m) => m.thread);
    await attachPlayerCounts(this.prisma, playedThreads, viewerId);
    const items = await resolveThreadListCards(this.prisma, playedThreads);

    return paginate(items, {
      cursor: members.length > 0 ? members[members.length - 1].id : null,
      hasMore,
    });
  }

  /** 查看指定用户创建的主题帖（本人可见全部含私密帖，他人仅见 PUBLIC 已发布帖） */
  async findByCreatedUser(targetId: string, viewerId?: string, cursor?: string, limit = 20) {
    const take = Math.min(limit, 50);
    const where: Prisma.ThreadWhereInput = {
      ownerId: targetId,
      ...visibleThreadOwnerWhere(viewerId),
      ...notDeleted,
      published: true,
    };

    if (targetId !== viewerId) {
      where.visibility = 'PUBLIC';
    }

    const threads = await this.prisma.thread.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: take + 1,
      cursor: cursor ? { id: cursor } : undefined,
      skip: cursor ? 1 : 0,
      include: threadListCardIncludeFor(viewerId),
    });

    const hasMore = threads.length > take;
    if (hasMore) threads.pop();

    await attachPlayerCounts(this.prisma, threads, viewerId);
    const items = await resolveThreadListCards(this.prisma, threads);

    return paginate(items, {
      cursor: items.length > 0 ? items[items.length - 1].id : null,
      hasMore,
    });
  }

  /** 当前用户担任协作者的已发布主题；公开与私密主题都按成员权限保持可读。 */
  async findMyCollaboratedThreads(userId: string, cursor?: string, limit = 20) {
    const take = Math.min(limit, 50);
    const decoded = cursor ? decodeCollaboratedThreadsCursor(cursor) : undefined;
    const threadWhere: Prisma.ThreadWhereInput = {
      ...visibleThreadOwnerWhere(userId),
      published: true,
      ...notDeleted,
      ...(decoded
        ? {
            OR: [
              { updatedAt: { lt: new Date(decoded.updatedAt) } },
              { updatedAt: new Date(decoded.updatedAt), id: { lt: decoded.id } },
            ],
          }
        : {}),
    };
    const members = await this.prisma.threadMember.findMany({
      where: {
        userId,
        role: 'COLLABORATOR',
        thread: threadWhere,
      },
      orderBy: [{ thread: { updatedAt: 'desc' } }, { thread: { id: 'desc' } }],
      take: take + 1,
      include: { thread: { include: threadListCardIncludeFor(userId) } },
    });

    const hasMore = members.length > take;
    if (hasMore) members.pop();
    const threads = members.map((member) => member.thread);
    await attachPlayerCounts(this.prisma, threads, userId);
    const items = await resolveThreadListCards(this.prisma, threads);
    const last = threads.at(-1);
    return paginate(items, {
      cursor: last ? encodeCollaboratedThreadsCursor(last) : null,
      hasMore,
    });
  }
}
