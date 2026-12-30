import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { visiblePostWhere } from '../access/block-visibility.where';
import { publishedThreadVisibilityWhere } from '../access/thread-visibility.where';
import { CursorPaginationDto } from '../common/dto/pagination.dto';
import { paginate } from '../common/dto/paginated-result';
import { beforeRecentCursor, recentCursor } from '../common/recent-cursor';
import { notFound } from '../common/exceptions/business.exception';
import { ErrorCode } from '../common/exceptions/error-codes';
import { truncateMarkdownToCompactPlainText } from '../common/markdown-truncate';
import { PrismaService } from '../prisma/prisma.service';

function visibleFloor(userId: string): Prisma.PostWhereInput {
  return {
    kind: 'FLOOR',
    ...visiblePostWhere(userId),
    thread: publishedThreadVisibilityWhere(userId),
  };
}

@Injectable()
export class PostBookmarksService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(userId: string, { cursor, limit = 20 }: CursorPaginationDto) {
    const rows = await this.prisma.postBookmark.findMany({
      where: { userId, post: visibleFloor(userId), ...(cursor ? beforeRecentCursor(cursor) : {}) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      select: {
        id: true, createdAt: true,
        post: {
          select: {
            id: true, threadId: true, subthreadId: true, content: true,
            parentPostId: true, floorNumber: true, replyNumber: true,
            parentPost: { select: { floorNumber: true } },
            thread: { select: { title: true } }, subthread: { select: { title: true } },
          },
        },
      },
    });
    const hasMore = rows.length > limit;
    if (hasMore) rows.pop();
    const last = rows.at(-1);
    const items = rows.map(({ createdAt, post }) => ({
      postId: post.id, threadId: post.threadId, subthreadId: post.subthreadId,
      threadTitle: post.thread.title, subthreadTitle: post.subthread.title,
      parentPostId: post.parentPostId, floorNumber: post.parentPost?.floorNumber ?? post.floorNumber,
      replyNumber: post.replyNumber, createdAt,
      preview: truncateMarkdownToCompactPlainText(post.content, 120, 60),
    }));
    return paginate(items, {
      hasMore,
      cursor: hasMore && last
        ? recentCursor(last)
        : null,
    });
  }

  async status(userId: string, postId: string) {
    const post = await this.prisma.post.findFirst({
      where: { id: postId, ...visibleFloor(userId) },
      select: { bookmarks: { where: { userId }, select: { id: true } } },
    });
    if (!post) throw notFound(ErrorCode.POST_NOT_FOUND, '楼层不可用');
    return { postId, isBookmarked: post.bookmarks.length > 0 };
  }

  async save(userId: string, postId: string) {
    return this.prisma.$transaction(async (tx) => {
      const post = await tx.post.findFirst({
        where: { id: postId, ...visibleFloor(userId) },
        select: { id: true },
      });
      if (!post) throw notFound(ErrorCode.POST_NOT_FOUND, '楼层不可用');
      await tx.postBookmark.createMany({ data: [{ postId, userId }], skipDuplicates: true });
      return { postId, isBookmarked: true };
    });
  }

  async remove(userId: string, postId: string) {
    await this.prisma.postBookmark.deleteMany({ where: { postId, userId } });
    return { postId, isBookmarked: false };
  }
}
