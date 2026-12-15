import { Prisma } from '@prisma/client';
import { ReplyOrder } from '../common/dto/reply-query.dto';
import { ErrorCode } from '../common/exceptions/error-codes';
import { decodeDiscussionCursor, encodeDiscussionCursor } from './discussion-cursor';
import { DiscussionWindowService } from './discussion-window.service';

const secret = 'discussion-window-unit-test-secret';
const cursorContext = {
  scope: 'replies' as const,
  scopeId: 'root',
  order: ReplyOrder.OLDEST,
  authorId: null,
  viewerId: 'viewer',
};
function ref(id: string, number: number) {
  return { id, floorNumber: number, replyNumber: number };
}
function setup() {
  const tx = {
    post: {
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      aggregate: jest
        .fn()
        .mockResolvedValue({
          _count: 4,
          _min: { floorNumber: 1, replyNumber: 1 },
          _max: { floorNumber: 9, replyNumber: 9 },
        }),
      groupBy: jest.fn().mockResolvedValue([]),
    },
    $queryRaw: jest.fn().mockResolvedValue([]),
  };
  const prisma = { $transaction: jest.fn(async (run: (client: typeof tx) => unknown) => run(tx)) };
  const parent = { threadId: 'thread', thread: { ownerId: 'owner' } };
  const queries = {
    findSubthreadContext: jest.fn().mockResolvedValue(parent),
    findDiscussionRoot: jest.fn().mockResolvedValue(parent),
    isEligibleDiscussionAuthor: jest.fn().mockResolvedValue(true),
  };
  const service = new DiscussionWindowService(
    prisma as never,
    queries as never,
    { getOrThrow: () => secret } as never,
  );
  return { service, tx, prisma, queries };
}

describe('DiscussionWindowService', () => {
  it('同一快照恢复窗口与置顶顺序，复用重叠楼层并附带受限回复预览', async () => {
    const { service, tx, prisma, queries } = setup();
    tx.post.findMany
      .mockResolvedValueOnce([ref('p2', 2), ref('p4', 4)])
      .mockResolvedValueOnce([ref('p4', 4)])
      .mockResolvedValueOnce([{ id: 'p4' }, { id: 'p2' }])
      .mockResolvedValueOnce([
        { id: 'r1', parentPostId: 'p2' },
        { id: 'r2', parentPostId: 'p4' },
        { id: 'r3', parentPostId: 'p2' },
      ]);
    tx.$queryRaw.mockResolvedValue([{ id: 'r1' }, { id: 'r2' }, { id: 'r3' }]);
    tx.post.groupBy.mockResolvedValue([
      { parentPostId: 'p2', _count: 8 },
      { parentPostId: 'p4', _count: 1 },
    ]);

    const result = await service.find('floors', 'sub', { limit: 2 }, 'viewer');

    expect(result.items.map((row) => row.id)).toEqual(['p2', 'p4']);
    expect(result.pinnedItems.map((row) => row.id)).toEqual(['p4']);
    expect(result.items[0]).toMatchObject({
      _count: { replies: 8 },
      replies: [{ id: 'r1' }, { id: 'r3' }],
    });
    expect(result.items[1]).toMatchObject({ _count: { replies: 1 }, replies: [{ id: 'r2' }] });
    expect(result.pinnedItems[0]).toEqual(result.items[1]);
    expect(tx.post.findFirst).not.toHaveBeenCalled();
    expect(tx.post.aggregate).toHaveBeenCalledWith({
      where: expect.any(Object),
      _count: true,
      _min: { floorNumber: true },
      _max: { floorNumber: true },
    });
    expect(tx.post.findMany.mock.calls[2][0].where.id.in).toEqual(['p2', 'p4']);
    expect(queries.findSubthreadContext).toHaveBeenCalledWith('sub', 'viewer', tx);
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
    });
    const context = { ...cursorContext, scope: 'floors' as const, scopeId: 'sub' };
    expect(decodeDiscussionCursor(result.beforeCursor!, context, secret)).toMatchObject({
      direction: 'before',
      number: 2,
    });
    expect(decodeDiscussionCursor(result.afterCursor!, context, secret)).toMatchObject({
      direction: 'after',
      number: 4,
    });
  });

  it('围绕目标编号保持自然顺序，缺少前半页时补足后半页且不附加置顶', async () => {
    const { service, tx } = setup();
    tx.post.findFirst.mockResolvedValueOnce({ ...ref('p5', 5), authorId: 'author' });
    tx.post.aggregate.mockResolvedValueOnce({
      _count: 4,
      _min: { floorNumber: 4 },
      _max: { floorNumber: 9 },
    });
    tx.post.findMany
      .mockResolvedValueOnce([ref('p4', 4)])
      .mockResolvedValueOnce([ref('p5', 5), ref('p6', 6), ref('p9', 9)])
      .mockResolvedValueOnce(['p9', 'p5', 'p4', 'p6'].map((id) => ({ id })));

    const result = await service.find('floors', 'sub', { number: 5, limit: 5 });

    expect(result.target).toEqual({ id: 'p5', number: 5 });
    expect(result).toMatchObject({
      hasBefore: false, hasAfter: false, beforeCursor: null, afterCursor: null,
    });
    expect(result.items[0]).toMatchObject({ _count: { replies: 0 }, replies: [] });
    expect(tx.post.findFirst).toHaveBeenCalledTimes(1);
    expect(result.items.map((row) => row.id)).toEqual(['p4', 'p5', 'p6', 'p9']);
    expect(result.pinnedItems).toEqual([]);
    expect(tx.post.findMany.mock.calls[0][0]).toMatchObject({
      where: { AND: [{}, { floorNumber: { lt: 5 } }] },
      orderBy: { floorNumber: 'desc' },
      take: 2,
    });
    expect(tx.post.findMany.mock.calls[1][0]).toMatchObject({
      where: { AND: [{}, { floorNumber: { gte: 5 } }] },
      take: 4,
    });
  });

  it('按最新排序定位回复 ID，前后比较方向随排序反转', async () => {
    const { service, tx, queries } = setup();
    tx.post.findFirst.mockResolvedValueOnce({ ...ref('r5', 5), authorId: 'author' });
    tx.post.findMany
      .mockResolvedValueOnce([ref('r6', 6), ref('r9', 9)])
      .mockResolvedValueOnce([ref('r5', 5), ref('r4', 4)])
      .mockResolvedValueOnce(['r4', 'r5', 'r6', 'r9'].map((id) => ({ id })));

    const result = await service.find('replies', 'root', {
      postId: 'r5',
      order: ReplyOrder.NEWEST,
      limit: 5,
    });

    expect(result.items.map((row) => row.id)).toEqual(['r9', 'r6', 'r5', 'r4']);
    expect(queries.findDiscussionRoot).toHaveBeenCalledWith('root', undefined, tx);
    expect(tx.post.findMany.mock.calls[0][0]).toMatchObject({
      where: { AND: [{}, { replyNumber: { gt: 5 } }] },
      orderBy: { replyNumber: 'asc' },
    });
    expect(tx.post.findMany.mock.calls[1][0]).toMatchObject({
      where: { AND: [{}, { replyNumber: { lte: 5 } }] },
      orderBy: { replyNumber: 'desc' },
    });
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it.each(['before', 'after'] as const)(
    '游标 %s 只返回相邻窗口并保留用户阅读顺序',
    async (direction) => {
      const { service, tx } = setup();
      const [low, high] = direction === 'before' ? [2, 4] : [6, 8];
      tx.post.aggregate.mockResolvedValueOnce({
        _count: 2, _min: { replyNumber: low }, _max: { replyNumber: high },
      });
      const cursor = encodeDiscussionCursor(
        {
          ...cursorContext,
          version: 1,
          number: 5,
          direction,
        },
        secret,
      );
      tx.post.findMany
        .mockResolvedValueOnce(
          direction === 'before' ? [ref('r4', 4), ref('r2', 2)] : [ref('r6', 6), ref('r8', 8)],
        )
        .mockResolvedValueOnce(['r8', 'r4', 'r6', 'r2'].map((id) => ({ id })));

      const result = await service.find('replies', 'root', { cursor, limit: 2 }, 'viewer');

      expect(result.items.map((row) => row.id)).toEqual(
        direction === 'before' ? ['r2', 'r4'] : ['r6', 'r8'],
      );
      expect(result).toMatchObject({
        target: null,
        pinnedItems: [],
        hasBefore: false,
        hasAfter: false,
      });
      expect(tx.post.findMany.mock.calls[0][0].where.AND[1]).toEqual({
        replyNumber: direction === 'before' ? { lt: 5 } : { gt: 5 },
      });
    },
  );

  it.each([
    [ReplyOrder.OLDEST, [2, 5], false, true],
    [ReplyOrder.OLDEST, [5, 8], true, false],
    [ReplyOrder.NEWEST, [8, 5], false, true],
    [ReplyOrder.NEWEST, [5, 2], true, false],
    [ReplyOrder.NEWEST, [5], true, true],
  ] as const)('按作者筛选有编号空洞的窗口 %s %j 仅用筛选后上下界判断翻页', async (
    order, numbers, hasBefore, hasAfter,
  ) => {
    const { service, tx } = setup();
    const context = { ...cursorContext, order, authorId: 'author' };
    const cursor = encodeDiscussionCursor({
      ...context,
      version: 1,
      number: numbers[0] + (order === ReplyOrder.OLDEST ? -1 : 1),
      direction: 'after',
    }, secret);
    tx.post.aggregate
      .mockResolvedValueOnce({ _count: 3, _min: { replyNumber: 2 }, _max: { replyNumber: 8 } })
      .mockResolvedValueOnce({ _max: { replyNumber: 99 } });
    const refs = numbers.map((n) => ref('r' + n, n));
    tx.post.findMany.mockResolvedValueOnce(refs).mockResolvedValueOnce([...refs].reverse());
    const result = await service.find('replies', 'root', {
      order, authorId: 'author', cursor, limit: numbers.length,
    }, 'viewer');
    expect(result).toMatchObject({ total: 3, maxNumber: 99, hasBefore, hasAfter });
    expect(tx.post.findFirst).not.toHaveBeenCalled();
    expect(tx.post.aggregate).toHaveBeenNthCalledWith(1, {
      where: expect.objectContaining({ authorId: 'author' }),
      _count: true, _min: { replyNumber: true }, _max: { replyNumber: true },
    });
    expect(tx.post.aggregate.mock.calls[1][0].where).not.toHaveProperty('authorId');
    expect(result.beforeCursor && decodeDiscussionCursor(result.beforeCursor, context, secret).number)
      .toEqual(hasBefore ? numbers[0] : null);
    expect(result.afterCursor && decodeDiscussionCursor(result.afterCursor, context, secret).number)
      .toEqual(hasAfter ? numbers.at(-1) : null);
  });

  it('游标之外没有剩余行时不签发空窗口游标', async () => {
    const { service, tx } = setup();
    const cursor = encodeDiscussionCursor({
      ...cursorContext, version: 1, number: 9, direction: 'after',
    }, secret);
    const result = await service.find('replies', 'root', { cursor }, 'viewer');
    expect(result).toMatchObject({
      total: 4, items: [], beforeCursor: null, afterCursor: null, hasBefore: false, hasAfter: false,
    });
    expect(tx.post.findFirst).not.toHaveBeenCalled();
  });

  it('失去作者资格后返回空集合，但编号上界仍来自当前可见范围', async () => {
    const { service, tx, queries } = setup();
    queries.isEligibleDiscussionAuthor.mockResolvedValue(false);
    tx.post.aggregate
      .mockResolvedValueOnce({ _count: 0, _min: { floorNumber: null }, _max: { floorNumber: null } })
      .mockResolvedValueOnce({ _max: { floorNumber: 99 } });

    const result = await service.find('floors', 'sub', { authorId: 'former', limit: 100 });

    expect(result).toMatchObject({
      items: [],
      pinnedItems: [],
      total: 0,
      maxNumber: 99,
      hasBefore: false,
      hasAfter: false,
      beforeCursor: null,
      afterCursor: null,
    });
    expect(tx.post.findMany.mock.calls[0][0]).toMatchObject({
      where: { id: { in: [] }, authorId: 'former' },
      take: 50,
    });
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it.each([false, true])('目标不属于当前作者筛选时拒绝定位（资格=%s）', async (eligible) => {
    const { service, tx, queries } = setup();
    queries.isEligibleDiscussionAuthor.mockResolvedValue(eligible);
    tx.post.findFirst.mockResolvedValue({ ...ref('target', 1), authorId: 'other' });
    await expect(
      service.find('floors', 'sub', { number: 1, authorId: 'selected' }),
    ).rejects.toMatchObject({ errorCode: ErrorCode.DISCUSSION_TARGET_FILTERED });
    expect(tx.post.aggregate).not.toHaveBeenCalled();
  });

  it('不可见目标与不可读父范围均在正文载入前拒绝', async () => {
    const { service, tx, queries } = setup();
    await expect(service.find('floors', 'sub', { number: 3 })).rejects.toMatchObject({
      errorCode: ErrorCode.POST_NOT_FOUND,
    });
    queries.findSubthreadContext.mockRejectedValue(new Error('denied'));
    await expect(service.find('floors', 'sub', {})).rejects.toThrow('denied');
    expect(tx.post.findMany).not.toHaveBeenCalled();
  });

  it('多定位条件或借用其他用户游标在数据库访问前拒绝', async () => {
    const { service, prisma } = setup();
    await expect(service.find('floors', 'sub', { number: 1, postId: 'p1' })).rejects.toMatchObject({
      errorCode: ErrorCode.BAD_REQUEST,
    });
    const cursor = encodeDiscussionCursor(
      {
        ...cursorContext,
        version: 1,
        number: 5,
        direction: 'after',
      },
      secret,
    );
    await expect(service.find('replies', 'root', { cursor }, 'other')).rejects.toMatchObject({
      errorCode: ErrorCode.INVALID_CURSOR,
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
