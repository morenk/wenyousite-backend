import { Test, TestingModule } from '@nestjs/testing';
import { NotificationsService } from './notifications.service';
import { PrismaService } from '../prisma/prisma.service';

const mockPrisma = {
  $queryRaw: jest.fn().mockResolvedValue([]),
  thread: { findMany: jest.fn() },
  notification: {
    findMany: jest.fn(),
    create: jest.fn(),
    createMany: jest.fn(),
    count: jest.fn(),
    updateMany: jest.fn(),
    deleteMany: jest.fn(),
  },
};

describe('NotificationsService', () => {
  let service: NotificationsService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [NotificationsService, { provide: PrismaService, useValue: mockPrisma }],
    }).compile();
    service = module.get<NotificationsService>(NotificationsService);
    jest.clearAllMocks();
  });

  it('系统通知保留标题正文，兼容空标题或历史错误类型，按时间与 ID 稳定排序', async () => {
    const base = { userId: 'u1', type: 'system', content: '正文', isRead: false };
    mockPrisma.notification.findMany.mockResolvedValue([
      { ...base, id: 'b', payload: { title: ' 维护安排 ', campaignId: 'campaign-1' } },
      { ...base, id: 'a', payload: { title: 42, campaignId: [] } },
    ]);
    const { items } = await service.findAll('u1');
    expect(items[0]).toMatchObject({
      content: '正文', payload: { title: '维护安排', campaignId: 'campaign-1', schemaVersion: 1 },
      target: { kind: 'none', state: 'NO_TARGET' }, isRead: false,
    });
    expect(items[1]).toMatchObject({ content: '正文', payload: { title: null, campaignId: null, schemaVersion: 1 } });
    expect(mockPrisma.notification.findMany.mock.calls[0][0].orderBy).toEqual([{ createdAt: 'desc' }, { id: 'desc' }]);
  });

  it('仅脱敏旧版即时站务事件键，保持收件和重放标识稳定', async () => {
    const userId = 'c000000000000000000000001';
    const creator = 'c000000000000000000000002';
    const uuid = '06be33a3-c3c6-4cf4-b785-5e8c398da9fd';
    const current = 'system:' + uuid + ':' + userId;
    const legacy = 'system:' + creator + ':' + uuid + ':' + userId;
    const base = { userId, type: 'system', content: '正文', isRead: false };
    const rows = [
      { ...base, id: '1', eventKey: legacy },
      { ...base, id: '2', eventKey: current },
      { ...base, id: '3', eventKey: 'campaign:' + creator + ':' + userId },
      { ...base, id: '4', fromUserId: creator, eventKey: legacy },
      { ...base, id: '5', eventKey: 'thread-collaborator-role:' + creator + ':' + userId },
      { ...base, id: '6', eventKey: 'system:other:' + uuid + ':' + userId },
      { ...base, id: '7', eventKey: legacy.replace(uuid, 'event') },
      { ...base, id: '8', eventKey: legacy.replace(userId, creator) },
    ];
    mockPrisma.notification.findMany.mockResolvedValue(rows);
    const expected = [current, ...rows.slice(1).map((item) => item.eventKey)];
    for (let attempt = 0; attempt < 2; attempt++) {
      const { items } = await service.findAll(userId);
      expect(items.map((item) => item.eventKey)).toEqual(expected);
    }
    expect(rows[0].eventKey).toBe(legacy);
    expect(mockPrisma.notification.updateMany).not.toHaveBeenCalled();
  });

  it('人工跳转目标失效保留站务正文与标题，清空关联字段并落库已读', async () => {
    const base = {
      id: 'n1', userId: 'u1', type: 'system', eventKey: 'system:admin:uuid:u1',
      content: '站务正文', isRead: false, threadId: 'thread1',
      thread: { id: 'thread1', title: '目标标题', deletedAt: null },
      payload: { title: '站务标题', threadId: 'thread1', threadTitle: '目标标题' },
    };
    mockPrisma.notification.findMany.mockResolvedValue([base]);
    mockPrisma.thread.findMany.mockResolvedValueOnce([{ id: 'thread1' }]).mockResolvedValueOnce([]);
    const active = await service.findAll('u1');
    expect(active.items[0]).toMatchObject({
      isRead: false, target: { kind: 'thread', state: 'ACTIVE', threadId: 'thread1' },
    });
    const hidden = await service.findAll('u1');
    expect(hidden.items[0]).toMatchObject({
      content: '站务正文', payload: { title: '站务标题' }, isRead: true, thread: null, threadId: null,
      target: { kind: 'none', state: 'CONTENT_DELETED', threadId: null },
    });
    expect(hidden.items[0].payload).not.toHaveProperty('threadId');
    expect(hidden.items[0].payload).not.toHaveProperty('threadTitle');
    expect(mockPrisma.notification.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['n1'] }, userId: 'u1', isRead: false }, data: { isRead: true },
    });
  });

  it('findAll 应返回目标对象的删除状态 deletedAt，供前端识别已删除跳转对象', async () => {
    mockPrisma.notification.findMany.mockResolvedValue([]);
    await service.findAll('u1');
    expect(mockPrisma.notification.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          post: expect.objectContaining({ select: expect.objectContaining({ deletedAt: true }) }),
          thread: expect.objectContaining({ select: expect.objectContaining({ deletedAt: true }) }),
          moment: expect.objectContaining({ select: expect.objectContaining({ deletedAt: true }) }),
          fromUser: expect.objectContaining({
            select: expect.objectContaining({ deletedAt: true }),
          }),
        }),
      }),
    );
  });

  it('findAll 应保留删除目标历史，并按当前成员资格隔离私密主题', async () => {
    mockPrisma.notification.findMany.mockResolvedValue([]);
    await service.findAll('u1', undefined, 20, ['new_post']);
    const call = mockPrisma.notification.findMany.mock.calls[0][0];
    expect(call.where.type.in).toEqual(
      expect.arrayContaining(['new_post', 'new_floor', 'subthread_created']),
    );
    expect(call.where.AND.at(-1).OR).toEqual(
      expect.arrayContaining([
        { threadId: null, postId: null },
        {
          thread: {
            published: true,
            visibility: 'PRIVATE',
            members: { some: { userId: 'u1' } },
          },
        },
      ]),
    );
  });

  it('仅未读和分组先于分页，页尾失效时用原时间及 ID 继续取数', async () => {
    const createdAt = new Date('2026-01-01T00:00:00Z');
    const system = { userId: 'u1', type: 'system', isRead: false, createdAt };
    const invalid = { ...system, id: 'z', postId: 'p', post: { deletedAt: createdAt } };
    mockPrisma.notification.findMany.mockResolvedValueOnce([invalid, { ...system, id: 'b' }])
      .mockResolvedValueOnce([{ ...system, id: 'b' }, { ...system, id: 'a' }]);
    const first = await service.findAll('u1', undefined, 1, ['system'], true);
    expect(first.items.map((n) => n.id)).toEqual(['b']);
    expect(first.pagination.hasMore).toBe(true);
    const [initial, refill] = mockPrisma.notification.findMany.mock.calls;
    expect(initial[0].where.type).toEqual({ in: ['system'] });
    expect(initial[0].where.AND[0].AND[0]).toEqual({ isRead: false });
    expect(refill[0].where.AND[1].OR[1]).toEqual({ createdAt, id: { lt: 'z' } });
    mockPrisma.notification.findMany.mockResolvedValueOnce([{ ...system, id: 'a' }]);
    const next = await service.findAll('u1', first.pagination.cursor!, 1, ['system'], true);
    expect(next.items.map((n) => n.id)).toEqual(['a']);
    expect(next.pagination.hasMore).toBe(false);
    const last = mockPrisma.notification.findMany.mock.calls[2][0];
    expect(last.cursor).toBeUndefined();
    expect(last.where.AND[1].OR[1]).toEqual({ createdAt, id: { lt: 'b' } });
  });

  it('未读条件应排除管理员隐藏根评论下仍存活的回复', async () => {
    mockPrisma.notification.count.mockResolvedValue(0);

    await service.unreadCount('u1');

    const conditions = mockPrisma.notification.count.mock.calls[0][0].where.AND[1].OR;
    expect(conditions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          momentId: { not: null },
          momentCommentId: { not: null },
          moment: { deletedAt: null },
          momentComment: expect.objectContaining({
            deletedAt: null,
            OR: expect.arrayContaining([
              {
                parentComment: {
                  deletedAt: { not: null },
                  removalSource: { not: 'ADMIN' },
                },
              },
            ]),
          }),
        }),
      ]),
    );
  });

  it('删除目标保留在列表但导航字段清空，并立即持久化为已读', async () => {
    mockPrisma.notification.findMany.mockResolvedValue([
      {
        id: 'n-deleted',
        userId: 'u1',
        type: 'reply',
        content: '有人回复了你',
        payload: null,
        postId: 'post-1',
        threadId: 'thread-1',
        momentId: null,
        momentCommentId: null,
        fromUserId: 'u2',
        eventKey: 'reply:post-1:u1',
        isRead: false,
        createdAt: new Date(),
        post: {
          id: 'post-1',
          floorNumber: null,
          parentPostId: null,
          deletedAt: new Date(),
          parentPost: null,
          subthread: { deletedAt: null },
          thread: { deletedAt: null },
        },
        thread: { id: 'thread-1', title: '主题', deletedAt: null },
        moment: null,
        momentComment: null,
        fromUser: { id: 'u2', username: '用户', avatar: null, level: 1, deletedAt: null },
      },
    ]);

    const result = await service.findAll('u1');

    expect(result.items[0]).toEqual(
      expect.objectContaining({
        isRead: true,
        postId: null,
        threadId: null,
        target: expect.objectContaining({ kind: 'none', state: 'CONTENT_DELETED' }),
      }),
    );
    expect(mockPrisma.notification.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['n-deleted'] }, userId: 'u1', isRead: false },
      data: { isRead: true },
    });
  });

  it('findAll 应把历史 new_floor 类型归一为 new_post', async () => {
    mockPrisma.notification.findMany.mockResolvedValue([{ id: 'n-old', type: 'new_floor' }]);
    const result = await service.findAll('u1');
    expect(result.items[0].type).toBe('new_post');
  });

  it('create 应该传递结构化导航字段', async () => {
    mockPrisma.notification.create.mockResolvedValue({ id: 'n1', userId: 'u1' });
    await service.create('u1', 'reply', '内容', { postId: 'p1', threadId: 't1', fromUserId: 'u2' });
    expect(mockPrisma.notification.create).toHaveBeenCalledWith({
      data: {
        userId: 'u1',
        type: 'reply',
        content: '内容',
        postId: 'p1',
        threadId: 't1',
        fromUserId: 'u2',
      },
    });
  });

  it('create 应该支持系统通知（fromUserId 为空）', async () => {
    mockPrisma.notification.create.mockResolvedValue({ id: 'n2', userId: 'u1' });
    await service.create('u1', 'system', '系统通知内容');
    expect(mockPrisma.notification.create).toHaveBeenCalledWith({
      data: { userId: 'u1', type: 'system', content: '系统通知内容' },
    });
  });

  it('createMany 应该批量创建', async () => {
    mockPrisma.notification.createMany.mockResolvedValue({});
    await service.createMany([
      { userId: 'u1', type: 'reply', content: 'a', postId: 'p1', threadId: 't1', fromUserId: 'u2' },
      { userId: 'u2', type: 'reply', content: 'a', postId: 'p1', threadId: 't1', fromUserId: 'u3' },
    ]);
    expect(mockPrisma.notification.createMany).toHaveBeenCalled();
  });

  it('createMany 应该支持空数组不报错', async () => {
    await service.createMany([]);
    expect(mockPrisma.notification.createMany).not.toHaveBeenCalled();
  });

  it('unreadCount 应该返回未读数', async () => {
    mockPrisma.notification.count.mockResolvedValue(5);
    expect(await service.unreadCount('u1')).toBe(5);
    const where = mockPrisma.notification.count.mock.calls[0][0].where;
    expect(where.AND[0]).toEqual(
      expect.objectContaining({ userId: 'u1', AND: expect.arrayContaining([{ isRead: false }]) }),
    );
  });

  it('markAllAsRead 应该标记全部已读', async () => {
    mockPrisma.notification.updateMany.mockResolvedValue({ count: 3 });
    await service.markAllAsRead('u1');
    expect(mockPrisma.notification.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          userId: 'u1',
          AND: expect.arrayContaining([{ isRead: false }]),
        }),
        data: { isRead: true },
      }),
    );
  });

  it('setReadStatus 应该支持标记未读', async () => {
    mockPrisma.notification.updateMany.mockResolvedValue({ count: 1 });
    await service.setReadStatus('n1', 'u1', false);
    const where = mockPrisma.notification.updateMany.mock.calls[0][0].where;
    expect(where.AND[0]).toEqual(
      expect.objectContaining({ userId: 'u1', AND: expect.arrayContaining([{ id: 'n1' }]) }),
    );
  });

  it('remove 应该硬删除单条通知', async () => {
    mockPrisma.notification.deleteMany.mockResolvedValue({ count: 1 });
    await service.remove('n1', 'u1');
    expect(mockPrisma.notification.deleteMany).toHaveBeenCalledWith({
      where: { id: 'n1', userId: 'u1' },
    });
  });
});
