import { NotificationProducer } from '../notifications/notification.producer';
import { PrismaService } from '../prisma/prisma.service';
import { SendSystemNotificationDto } from './dto/send-system-notification.dto';
import { AdminService } from './admin.service';
import { AuditService } from '../moderation/audit.service';

describe('AdminService', () => {
  const prisma = {
    thread: { findFirst: jest.fn() },
    user: { count: jest.fn(), findMany: jest.fn() },
    notification: { findMany: jest.fn() },
  };
  const producer = { notify: jest.fn() };
  const audit = { record: jest.fn() };
  let service: AdminService;

  beforeEach(() => {
    jest.clearAllMocks();
    producer.notify.mockImplementation(
      async (_type: string, recipients: string[]) => recipients.length,
    );
    prisma.thread.findFirst.mockResolvedValue({
      id: 'thread-1',
      ownerId: 'owner-1',
      title: '公告',
    });
    audit.record.mockResolvedValue({});
    service = new AdminService(
      prisma as unknown as PrismaService,
      producer as unknown as NotificationProducer,
      audit as unknown as AuditService,
    );
    jest
      .spyOn(
        (service as unknown as { logger: { log: (...args: unknown[]) => void } }).logger,
        'log',
      )
      .mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  it('显式接收者优先于条件且始终排除注销用户', () => {
    expect(
      service.buildRecipientWhere({
        recipientIds: ['user-1'],
        conditions: { role: ['USER'] },
      } as SendSystemNotificationDto),
    ).toEqual({
      id: { in: ['user-1'] },
      deletedAt: null,
    });
  });

  it('组合角色和注册时间条件', () => {
    expect(
      service.buildRecipientWhere({
        conditions: {
          role: ['USER'],
          createdAfter: '2026-01-01T00:00:00.000Z',
          createdBefore: '2026-06-01T00:00:00.000Z',
        },
      } as SendSystemNotificationDto),
    ).toEqual({
      deletedAt: null,
      role: { in: ['USER'] },
      createdAt: {
        gte: new Date('2026-01-01T00:00:00.000Z'),
        lte: new Date('2026-06-01T00:00:00.000Z'),
      },
    });
  });

  it('预览仅统计接收者而不发送', async () => {
    prisma.user.count.mockResolvedValue(12);
    const dto = {
      content: '维护通知',
      conditions: { role: ['USER'] },
    } as SendSystemNotificationDto;

    await expect(service.previewRecipients(dto)).resolves.toEqual({ recipientCount: 12 });
    expect(producer.notify).not.toHaveBeenCalled();
  });

  it('没有接收者时不入队也不写审计日志', async () => {
    prisma.user.count.mockResolvedValue(0);

    await expect(
      service.sendSystemNotification(
        { content: '维护通知' } as SendSystemNotificationDto,
        'admin-1',
      ),
    ).resolves.toEqual({ recipientCount: 0 });
    expect(prisma.user.findMany).not.toHaveBeenCalled();
    expect(producer.notify).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('按稳定游标分批发送并用同一事件键写审计日志', async () => {
    const firstBatch = Array.from({ length: 500 }, (_, index) => ({ id: `user-${index}` }));
    prisma.user.count.mockResolvedValue(502);
    prisma.user.findMany
      .mockResolvedValueOnce(firstBatch)
      .mockResolvedValueOnce([{ id: 'user-500' }, { id: 'user-501' }]);
    const content = '系'.repeat(250);

    await expect(
      service.sendSystemNotification(
        {
          content,
          payload: { kind: 'maintenance' },
          threadId: 'thread-1',
        } as SendSystemNotificationDto,
        'admin-1',
        '127.0.0.1',
      ),
    ).resolves.toEqual({ recipientCount: 502, estimatedCount: 502 });

    expect(prisma.user.findMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        cursor: { id: 'user-499' },
        skip: 1,
      }),
    );
    expect(producer.notify).toHaveBeenCalledTimes(2);
    const firstOptions = producer.notify.mock.calls[0][3];
    const secondOptions = producer.notify.mock.calls[1][3];
    expect(firstOptions.eventKey).toMatch(/^system:[a-f0-9-]{36}$/);
    expect(firstOptions.eventKey).not.toContain('admin-1');
    expect(secondOptions.eventKey).toBe(firstOptions.eventKey);
    expect(audit.record.mock.calls[0][0].metadata).not.toHaveProperty('content');
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: 'admin-1',
        action: 'SYSTEM_NOTIFICATION_SENT',
        ip: '127.0.0.1',
        metadata: expect.objectContaining({ recipientCount: 502, estimatedCount: 502 }),
      }),
    );
  });

  it('历史查询限制最大页长并正确生成下一页游标', async () => {
    const notifications = Array.from({ length: 51 }, (_, index) => ({ id: `n-${index}` }));
    prisma.notification.findMany.mockResolvedValue(notifications);

    await expect(service.getSystemNotificationHistory('n-before', 100)).resolves.toEqual({
      data: notifications.slice(0, 50),
      cursor: 'n-49',
      hasMore: true,
    });
    expect(prisma.notification.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          type: 'system',
          fromUserId: null,
          OR: [{ eventKey: { startsWith: 'system:' } }, { eventKey: { startsWith: 'campaign:' } }],
        }),
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 51,
        cursor: { id: 'n-before' },
        skip: 1,
      }),
    );
  });

  it('空历史返回空游标', async () => {
    prisma.notification.findMany.mockResolvedValue([]);

    await expect(service.getSystemNotificationHistory()).resolves.toEqual({
      data: [],
      cursor: null,
      hasMore: false,
    });
  });

  it('指定收件人去重并按最后实际送达的人数统计，预览与提交均检查公开目标', async () => {
    prisma.user.count.mockResolvedValue(2);
    prisma.user.findMany.mockResolvedValue([{ id: 'a' }, { id: 'b' }]);
    producer.notify.mockResolvedValueOnce(1);
    const dto = {
      recipientIds: ['a', 'a', 'b'],
      content: '维护正文',
      payload: { title: ' 标题 ' },
      threadId: 'thread-1',
    };
    await expect(service.previewRecipients(dto, 'admin')).resolves.toEqual({
      recipientCount: 2,
      thread: { id: 'thread-1', title: '公告' },
    });
    await expect(service.sendSystemNotification(dto, 'admin')).resolves.toEqual({
      recipientCount: 1,
      estimatedCount: 2,
    });
    expect(prisma.user.findMany.mock.calls[0][0].where).toMatchObject({
      id: { in: ['a', 'b'] },
      deletedAt: null,
      userBlocks: { none: { blockedId: 'owner-1' } },
      blockedBy: { none: { blockerId: 'owner-1' } },
    });
    expect(producer.notify).toHaveBeenCalledWith(
      'system',
      ['a', 'b'],
      '维护正文',
      expect.objectContaining({ threadId: 'thread-1', payload: { title: '标题' } }),
    );
    expect(prisma.thread.findFirst).toHaveBeenCalledTimes(2);
  });

  it('空名单及不可用目标不会误发，缺失目标与无权目标的错误相同', async () => {
    prisma.thread.findFirst.mockResolvedValue(null);
    await expect(
      service.sendSystemNotification({ content: '正文', recipientIds: [] }, 'admin'),
    ).rejects.toThrow();
    await expect(
      service.previewRecipients({ content: '正文', threadId: 'removed' }),
    ).rejects.toThrow('主题帖不存在或不可用');
    await expect(
      service.sendSystemNotification({ content: '正文', threadId: 'private' }, 'admin'),
    ).rejects.toThrow('主题帖不存在或不可用');
    expect(prisma.user.findMany).not.toHaveBeenCalled();
    expect(producer.notify).not.toHaveBeenCalled();
  });

  it('即时历史明确筛选并回显来源，绝不按全部 system 事件查询', async () => {
    prisma.notification.findMany.mockResolvedValue([]);
    await expect(
      service.getSystemNotificationHistory(undefined, 5, 'DIRECT'),
    ).resolves.toMatchObject({
      data: [],
      source: 'DIRECT',
    });
    expect(prisma.notification.findMany.mock.calls[0][0].where).toMatchObject({
      type: 'system',
      fromUserId: null,
      OR: [{ eventKey: { startsWith: 'system:' } }],
    });
  });

  it('用户搜索排除注销用户并限制最大条数', async () => {
    prisma.user.findMany.mockResolvedValue([{ id: 'user-1' }]);

    await expect(service.searchUsers('alice', 100)).resolves.toEqual({ data: [{ id: 'user-1' }] });
    expect(prisma.user.findMany).toHaveBeenCalledWith({
      where: {
        deletedAt: null,
        OR: [
          { username: { contains: 'alice', mode: 'insensitive' } },
          { email: { contains: 'alice', mode: 'insensitive' } },
        ],
      },
      select: expect.any(Object),
      take: 50,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  });
});
