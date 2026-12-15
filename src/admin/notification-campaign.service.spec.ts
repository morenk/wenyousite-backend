import type { ThreadAccessService } from '../access/thread-access.service';
import type { MobilePushProducer } from '../mobile-push/mobile-push.producer';
import { NotificationDeliveryService } from '../notifications/notification-delivery.service';
import { NotificationEligibilityService } from '../notifications/notification-eligibility.service';
import { NotificationProducer } from '../notifications/notification.producer';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../moderation/audit.service';
import { NotificationCampaignService } from './notification-campaign.service';

describe('NotificationCampaignService', () => {
  const campaigns = {
    findMany: jest.fn(),
    updateMany: jest.fn(),
    update: jest.fn(),
    updateManyAndReturn: jest.fn(),
    findUnique: jest.fn(),
    create: jest.fn(),
  };
  const prisma = {
    systemNotificationCampaign: campaigns,
    notification: { createManyAndReturn: jest.fn() },
    $queryRaw: jest.fn(),
    user: { findMany: jest.fn(), count: jest.fn() },
    thread: { findFirst: jest.fn() },
    $transaction: jest.fn(),
  };
  const pushes = { enqueue: jest.fn() };
  const stored = [{ id: 'notice', userId: 'user-501', eventKey: 'campaign:campaign-1:user-501' }];
  const audit = { record: jest.fn() };
  const actor = { id: 'admin', role: 'ADMIN' as const, username: 'admin' };
  const snapshot = {
    id: 'campaign-1',
    status: 'SENDING',
    dispatchAttempts: 1,
    lastAttemptAt: null,
  };
  const campaign = {
    ...snapshot,
    createdById: actor.id,
    dispatchAttempts: 2,
    audience: {},
    dispatchCursor: 'user-500',
    title: '维护通知',
    content: '系统将进行维护',
    destinationType: 'THREAD',
    destinationId: 'thread-1',
  };
  const lease = { id: campaign.id, status: 'SENDING', dispatchAttempts: campaign.dispatchAttempts };
  let service: NotificationCampaignService;

  beforeEach(() => {
    jest.resetAllMocks();
    campaigns.findMany.mockResolvedValue([snapshot]);
    campaigns.updateManyAndReturn.mockImplementation(async () => [{ ...campaign }]);
    campaigns.updateMany.mockResolvedValue({ count: 1 });
    prisma.$transaction.mockImplementation((fn: (tx: typeof prisma) => unknown) => fn(prisma));
    prisma.user.findMany.mockResolvedValue([{ id: 'user-501' }, { id: 'user-502' }]);
    prisma.thread.findFirst.mockResolvedValue({
      id: 'thread-1',
      title: '公开帖',
      ownerId: 'owner',
    });
    prisma.$queryRaw.mockResolvedValue([{ userId: null, total: 0 }]);
    prisma.notification.createManyAndReturn.mockResolvedValue(stored);
    const db = prisma as unknown as PrismaService;
    const eligibility = new NotificationEligibilityService(db, {} as ThreadAccessService);
    const delivery = new NotificationDeliveryService(
      db,
      pushes as unknown as MobilePushProducer,
      eligibility,
    );
    service = new NotificationCampaignService(
      prisma as unknown as PrismaService,
      new NotificationProducer(delivery),
      audit as unknown as AuditService,
    );
    jest
      .spyOn(
        (service as unknown as { logger: { error: (...args: unknown[]) => void } }).logger,
        'error',
      )
      .mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  it('过期发送租约从持久游标续传，保存实际投递人数，终态受领取次数约束', async () => {
    await service.dispatchDueCampaigns();
    expect(campaigns.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          OR: [
            expect.objectContaining({
              status: 'SCHEDULED',
              scheduledAt: { lte: expect.any(Date) },
            }),
            {
              status: 'SENDING',
              OR: [{ lastAttemptAt: null }, { lastAttemptAt: { lte: expect.any(Date) } }],
            },
          ],
        },
      }),
    );
    expect(campaigns.updateManyAndReturn).toHaveBeenCalledWith(
      expect.objectContaining({
        where: snapshot,
        data: expect.objectContaining({ dispatchAttempts: { increment: 1 } }),
      }),
    );
    expect(prisma.user.findMany.mock.calls[0][0].where).toMatchObject({
      id: { gt: 'user-500' },
      deletedAt: null,
      userBlocks: { none: { blockedId: 'owner' } },
    });
    expect(prisma.notification.createManyAndReturn).toHaveBeenCalledWith({
      data: ['user-501', 'user-502'].map((userId) => ({
        userId,
        type: 'system',
        content: campaign.content,
        threadId: 'thread-1',
        campaignId: campaign.id,
        eventKey: 'campaign:campaign-1:' + userId,
        payload: { title: campaign.title, campaignId: campaign.id },
      })),
      skipDuplicates: true,
      select: { id: true, userId: true, eventKey: true },
    });
    const where = { ...lease, dispatchCursor: 'user-500' };
    expect(campaigns.updateMany).toHaveBeenNthCalledWith(1, {
      where,
      data: { lastAttemptAt: expect.any(Date) },
    });
    expect(campaigns.updateMany).toHaveBeenNthCalledWith(2, {
      where,
      data: expect.objectContaining({
        dispatchCursor: 'user-502',
        recipientCount: { increment: 1 },
        status: 'SENT',
        sentAt: expect.any(Date),
        failureMessage: null,
      }),
    });
    expect(pushes.enqueue).toHaveBeenCalledTimes(1);
    expect(pushes.enqueue).toHaveBeenCalledWith({
      userId: 'user-501',
      notificationId: 'notice',
      kind: 'notification',
      eventKey: 'notification:campaign:campaign-1:user-501',
    });
  });

  it('进度更新丢失租约时回滚当前批次，提交失败也不能向设备排队', async () => {
    campaigns.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    await service.dispatchDueCampaigns();
    expect(pushes.enqueue).not.toHaveBeenCalled();
    expect(campaigns.updateMany).toHaveBeenLastCalledWith({
      where: lease,
      data: { failureMessage: '投递失败，稍后自动重试' },
    });
    prisma.$transaction
      .mockImplementationOnce((fn: (tx: typeof prisma) => unknown) => fn(prisma))
      .mockImplementationOnce(async (fn: (tx: typeof prisma) => unknown) => {
        await fn(prisma);
        throw new Error('提交失败');
      });
    await service.dispatchDueCampaigns();
    expect(pushes.enqueue).not.toHaveBeenCalled();
  });

  it.each([
    { attempts: 1, cursor: 'user-500', total: 1, last: 'user-501' },
    { attempts: 2, cursor: 'user-500', total: 503, last: 'user-1003' },
    { attempts: 0, cursor: null, total: 1000, last: 'user-1000' },
  ])(
    '兼容旧执行器已领取 $attempts 次，恢复全部 $total 条实存记录',
    async ({ attempts, cursor, total, last }) => {
      campaigns.findMany.mockResolvedValue([{ ...snapshot, dispatchAttempts: attempts }]);
      campaigns.updateManyAndReturn.mockResolvedValue([
        {
          ...campaign,
          dispatchAttempts: attempts + 1,
          dispatchCursor: cursor,
        },
      ]);
      prisma.$queryRaw.mockResolvedValue([{ userId: last, total }]);
      prisma.user.findMany.mockResolvedValue([]);
      await service.dispatchDueCampaigns();
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
      expect(prisma.$queryRaw.mock.calls[0][0].values).toEqual(
        cursor ? [campaign.id, cursor] : [campaign.id],
      );
      expect(campaigns.update).toHaveBeenCalledWith({
        where: { id: campaign.id },
        data: { dispatchCursor: last, recipientCount: { increment: total } },
      });
      expect(prisma.user.findMany.mock.calls[0][0].where.id).toEqual({ gt: last });
      expect(prisma.notification.createManyAndReturn).not.toHaveBeenCalled();
      expect(pushes.enqueue).not.toHaveBeenCalled();
    },
  );

  it('新计划不查询旧收件箱，末批进度与发送终态一起提交', async () => {
    campaigns.findMany.mockResolvedValue([
      { ...snapshot, status: 'SCHEDULED', dispatchAttempts: 0 },
    ]);
    campaigns.updateManyAndReturn.mockResolvedValue([
      { ...campaign, dispatchAttempts: 1, dispatchCursor: null },
    ]);
    await service.dispatchDueCampaigns();
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
    expect(campaigns.updateMany).toHaveBeenLastCalledWith({
      where: { id: campaign.id, status: 'SENDING', dispatchAttempts: 1, dispatchCursor: null },
      data: expect.objectContaining({ status: 'SENT', recipientCount: { increment: 1 } }),
    });
  });

  it('临时投递失败保留 SENDING 和游标，等待超时重试且不泄露内部异常', async () => {
    prisma.notification.createManyAndReturn.mockRejectedValue(
      new Error('database private content'),
    );
    await service.dispatchDueCampaigns();
    expect(campaigns.updateMany).toHaveBeenCalledTimes(2);
    expect(campaigns.updateMany).toHaveBeenLastCalledWith({
      where: lease,
      data: { failureMessage: '投递失败，稍后自动重试' },
    });
  });

  it('最后一次领取失败进入 FAILED，最后一次领取后进程中断也能回收', async () => {
    campaigns.findMany.mockResolvedValue([{ ...snapshot, dispatchAttempts: 9 }]);
    campaigns.updateManyAndReturn.mockResolvedValue([{ ...campaign, dispatchAttempts: 10 }]);
    prisma.notification.createManyAndReturn.mockRejectedValue(new Error('internal failure'));
    await service.dispatchDueCampaigns();
    expect(campaigns.updateMany).toHaveBeenLastCalledWith({
      where: { ...lease, dispatchAttempts: 10 },
      data: { status: 'FAILED', failureMessage: '投递失败，请核对发送记录' },
    });
    const stale = { ...snapshot, dispatchAttempts: 10 };
    campaigns.findMany.mockResolvedValue([stale]);
    await service.dispatchDueCampaigns();
    expect(campaigns.updateManyAndReturn).toHaveBeenLastCalledWith({
      where: stale,
      data: { status: 'FAILED', failureMessage: '投递失败，请核对发送记录' },
    });
    expect(prisma.notification.createManyAndReturn).toHaveBeenCalledTimes(1);
  });

  it('已失效的目标及未识别的历史受众不能降级为广播', async () => {
    prisma.thread.findFirst.mockResolvedValue(null);
    await service.dispatchDueCampaigns();
    expect(campaigns.updateMany).toHaveBeenLastCalledWith({
      where: lease,
      data: { status: 'FAILED', failureMessage: '目标主题帖不可用' },
    });
    campaigns.updateManyAndReturn.mockResolvedValue([
      { ...campaign, audience: { recipientIds: [] } },
    ]);
    await service.dispatchDueCampaigns();
    expect(campaigns.updateMany).toHaveBeenLastCalledWith({
      where: lease,
      data: { status: 'FAILED', failureMessage: '接收范围无效' },
    });
    expect(prisma.notification.createManyAndReturn).not.toHaveBeenCalled();
  });

  it('失去租约不能标记已完成，已取消的快照不能继续投递', async () => {
    campaigns.updateMany.mockResolvedValue({ count: 0 });
    await service.dispatchDueCampaigns();
    expect(campaigns.updateMany).toHaveBeenCalledTimes(1);
    campaigns.updateManyAndReturn.mockResolvedValue([]);
    await service.dispatchDueCampaigns();
    expect(prisma.notification.createManyAndReturn).not.toHaveBeenCalled();
    expect(prisma.user.findMany).not.toHaveBeenCalled();
  });

  it('计划开始后并发取消返回冲突，不记录虚假取消审计', async () => {
    campaigns.findUnique.mockResolvedValue({ status: 'SCHEDULED' });
    campaigns.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.cancel(snapshot.id, actor, {})).rejects.toMatchObject({ status: 409 });
    expect(campaigns.updateMany.mock.calls[0][0].where).toEqual({
      id: snapshot.id,
      status: 'SCHEDULED',
    });
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('历史失败详情不透传内部异常或发送游标', async () => {
    campaigns.findMany.mockResolvedValue([
      { ...campaign, status: 'FAILED', failureMessage: 'private' },
    ]);
    const { items } = await service.list({});
    expect(items[0]).toMatchObject({
      title: '维护通知',
      failureMessage: '投递失败，请核对发送记录',
    });
    expect(items[0]).not.toHaveProperty('dispatchCursor');
    expect(items[0]).not.toHaveProperty('dispatchAttempts');
  });
});
