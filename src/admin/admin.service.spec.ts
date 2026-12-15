import { Prisma } from '@prisma/client';
import type { ThreadAccessService } from '../access/thread-access.service';
import type { MobilePushProducer } from '../mobile-push/mobile-push.producer';
import { NotificationEligibilityService } from '../notifications/notification-eligibility.service';
import { NotificationDeliveryService } from '../notifications/notification-delivery.service';
import { NotificationProducer } from '../notifications/notification.producer';
import { PrismaService } from '../prisma/prisma.service';
import { SendSystemNotificationDto } from './dto/send-system-notification.dto';
import { AdminService } from './admin.service';
import { AuditService } from '../moderation/audit.service';

describe('AdminService', () => {
  const prisma = {
    thread: { findFirst: jest.fn() },
    user: { count: jest.fn(), findMany: jest.fn() },
    notification: { findMany: jest.fn(), createManyAndReturn: jest.fn() },
    $transaction: jest.fn(),
  };
  const tx = { thread: prisma.thread, user: prisma.user, notification: prisma.notification };
  const db = prisma as unknown as PrismaService;
  const pushes = { enqueue: jest.fn() };
  const producer = new NotificationProducer(
    new NotificationDeliveryService(
      db,
      pushes as unknown as MobilePushProducer,
      new NotificationEligibilityService(db, {} as ThreadAccessService),
    ),
  );
  const notify = jest.fn();
  producer.notify = notify;
  const audit = { record: jest.fn() };
  let service: AdminService;

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.$transaction.mockImplementation((fn: (client: typeof tx) => unknown) => fn(tx));
    notify.mockImplementation(async (_type: string, recipients: string[]) => recipients.length);
    prisma.thread.findFirst.mockResolvedValue({
      id: 'thread-1',
      ownerId: 'owner-1',
      title: '公告',
    });
    audit.record.mockResolvedValue({});
    service = new AdminService(
      prisma as unknown as PrismaService,
      producer,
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
    const firstOptions = notify.mock.calls[0][3];
    const secondOptions = notify.mock.calls[1][3];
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
    prisma.notification.createManyAndReturn.mockResolvedValueOnce([
      { id: 'row-a', userId: 'a', eventKey: 'key-a' },
    ]);
    const dto = {
      recipientIds: ['a', 'a', 'b'],
      content: '维护正文',
      payload: { title: ' 标题 ', legacy: { version: 1 } },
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
    const rows = prisma.notification.createManyAndReturn.mock.calls[0][0].data;
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      type: 'system',
      userId: 'a',
      content: '维护正文',
      threadId: 'thread-1',
      payload: { title: '标题', legacy: { version: 1 } },
      eventKey: expect.stringMatching(/^system:[a-f0-9-]{36}:a$/),
    });
    expect(rows[1].eventKey).toBe(rows[0].eventKey.slice(0, -1) + 'b');
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'SYSTEM_NOTIFICATION_SENT',
        metadata: { estimatedCount: 2, recipientCount: 1, conditions: null },
      }),
      tx,
    );
    expect(pushes.enqueue).toHaveBeenCalledTimes(1);
    expect(pushes.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'a', notificationId: 'row-a' }),
    );
    expect(prisma.thread.findFirst).toHaveBeenCalledTimes(2);
    expect(producer.notify).not.toHaveBeenCalled();
  });

  it('指定发送的审计或事务提交失败不排队，缺省 payload 仍以 JSON 空值写入', async () => {
    const dto = { content: '消息', recipientIds: ['a'] };
    prisma.user.findMany.mockResolvedValue([{ id: 'a' }]);
    prisma.notification.createManyAndReturn.mockResolvedValue([
      { id: 'note', userId: 'a', eventKey: 'key' },
    ]);
    audit.record.mockRejectedValueOnce(new Error('审计失败'));
    await expect(service.sendSystemNotification(dto, 'admin')).rejects.toThrow('审计失败');
    expect(prisma.notification.createManyAndReturn.mock.calls[0][0].data[0].payload).toBe(
      Prisma.JsonNull,
    );
    prisma.$transaction.mockImplementationOnce(async (fn: (client: typeof tx) => unknown) => {
      await fn(tx);
      throw new Error('提交失败');
    });
    await expect(service.sendSystemNotification(dto, 'admin')).rejects.toThrow('提交失败');
    expect(pushes.enqueue).not.toHaveBeenCalled();
  });

  it('明确指定的名单过长时拒绝，全部不可达时不入库、不审计、不排队', async () => {
    const dto = { content: '消息', recipientIds: ['a'] };
    await expect(
      service.sendSystemNotification({ ...dto, recipientIds: Array(101).fill('a') }, 'admin'),
    ).rejects.toThrow('100');
    expect(prisma.$transaction).not.toHaveBeenCalled();
    prisma.user.findMany.mockResolvedValue([]);
    await expect(service.sendSystemNotification(dto, 'admin')).resolves.toEqual({
      recipientCount: 0,
    });
    expect(prisma.notification.createManyAndReturn).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
    expect(pushes.enqueue).not.toHaveBeenCalled();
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
    await expect(
      service.sendSystemNotification(
        { content: '正文', recipientIds: ['a'], threadId: 'private' },
        'admin',
      ),
    ).rejects.toThrow('主题帖不存在或不可用');
    expect(prisma.notification.createManyAndReturn).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
    expect(pushes.enqueue).not.toHaveBeenCalled();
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
