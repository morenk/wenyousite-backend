import { NotificationProducer } from '../notifications/notification.producer';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../moderation/audit.service';
import { NotificationCampaignService } from './notification-campaign.service';

describe('NotificationCampaignService', () => {
  const campaigns = {
    findMany: jest.fn(),
    updateMany: jest.fn(),
    updateManyAndReturn: jest.fn(),
    findUnique: jest.fn(),
    create: jest.fn(),
  };
  const prisma = {
    systemNotificationCampaign: campaigns,
    user: { findMany: jest.fn(), count: jest.fn() },
    thread: { findFirst: jest.fn() },
    $transaction: jest.fn(),
  };
  const notifications = { notify: jest.fn() };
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
    campaigns.updateManyAndReturn.mockResolvedValue([campaign]);
    campaigns.updateMany.mockResolvedValue({ count: 1 });
    prisma.$transaction.mockImplementation((fn: (tx: typeof prisma) => unknown) => fn(prisma));
    prisma.user.findMany.mockResolvedValue([{ id: 'user-501' }, { id: 'user-502' }]);
    prisma.thread.findFirst.mockResolvedValue({
      id: 'thread-1',
      title: '公开帖',
      ownerId: 'owner',
    });
    notifications.notify.mockResolvedValue(1);
    service = new NotificationCampaignService(
      prisma as unknown as PrismaService,
      notifications as unknown as NotificationProducer,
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
    expect(notifications.notify).toHaveBeenCalledWith(
      'system',
      ['user-501', 'user-502'],
      '系统将进行维护',
      {
        eventKey: 'campaign:campaign-1',
        threadId: 'thread-1',
        campaignId: 'campaign-1',
        payload: { title: '维护通知', campaignId: 'campaign-1' },
      },
    );
    expect(campaigns.updateMany).toHaveBeenNthCalledWith(1, {
      where: lease,
      data: expect.objectContaining({
        dispatchCursor: 'user-502',
        recipientCount: { increment: 1 },
      }),
    });
    expect(campaigns.updateMany).toHaveBeenLastCalledWith({
      where: lease,
      data: { status: 'SENT', sentAt: expect.any(Date), failureMessage: null },
    });
  });

  it('临时投递失败保留 SENDING 和游标，等待超时重试且不泄露内部异常', async () => {
    notifications.notify.mockRejectedValue(new Error('database private content'));
    await service.dispatchDueCampaigns();
    expect(campaigns.updateMany).toHaveBeenCalledTimes(1);
    expect(campaigns.updateMany).toHaveBeenLastCalledWith({
      where: lease,
      data: { failureMessage: '投递失败，稍后自动重试' },
    });
  });

  it('最后一次领取失败进入 FAILED，最后一次领取后进程中断也能回收', async () => {
    campaigns.findMany.mockResolvedValue([{ ...snapshot, dispatchAttempts: 9 }]);
    campaigns.updateManyAndReturn.mockResolvedValue([{ ...campaign, dispatchAttempts: 10 }]);
    notifications.notify.mockRejectedValue(new Error('internal failure'));
    await service.dispatchDueCampaigns();
    expect(campaigns.updateMany).toHaveBeenLastCalledWith({
      where: { ...lease, dispatchAttempts: 10 },
      data: { status: 'FAILED', failureMessage: '投递失败，请核对发送记录' },
    });
    const stale = { ...snapshot, dispatchAttempts: 10 };
    campaigns.findMany.mockResolvedValue([stale]);
    await service.dispatchDueCampaigns();
    expect(campaigns.updateMany).toHaveBeenLastCalledWith({
      where: stale,
      data: { status: 'FAILED', failureMessage: '投递失败，请核对发送记录' },
    });
    expect(notifications.notify).toHaveBeenCalledTimes(1);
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
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('失去租约不能标记已完成，已取消的快照不能继续投递', async () => {
    campaigns.updateMany.mockResolvedValue({ count: 0 });
    await service.dispatchDueCampaigns();
    expect(campaigns.updateMany).toHaveBeenCalledTimes(1);
    campaigns.updateManyAndReturn.mockResolvedValue([]);
    await service.dispatchDueCampaigns();
    expect(notifications.notify).toHaveBeenCalledTimes(1);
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
