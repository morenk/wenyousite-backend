import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { MaintenanceNoticeService } from './maintenance-notice.service';
import { MetaController } from './meta.controller';

describe('公开维护公告', () => {
  const findFirst = jest.fn();
  const service = new MaintenanceNoticeService({
    siteOperationalSettings: { findFirst },
  } as unknown as PrismaService);
  const now = new Date('2026-12-15T00:00:00.000Z');
  const notice = {
    maintenanceTitle: ' 维护安排 ',
    maintenanceContent: ' 正文 ',
    maintenanceStartsAt: now,
    maintenanceEndsAt: new Date(now.getTime() + 1),
  };

  beforeEach(() => findFirst.mockReset());

  it('开始时间包含在内，仅返回已经设置且在生效期内的四个公开字段', async () => {
    findFirst.mockResolvedValue({ ...notice, registrationPausedUntil: now, updatedAt: now });
    await expect(service.current(now)).resolves.toEqual({
      title: '维护安排',
      content: '正文',
      startsAt: now,
      endsAt: notice.maintenanceEndsAt,
    });
    expect(findFirst).toHaveBeenCalledWith({
      where: { id: 'default', maintenanceStartsAt: { lte: now }, maintenanceEndsAt: { gt: now } },
      select: {
        maintenanceTitle: true,
        maintenanceContent: true,
        maintenanceStartsAt: true,
        maintenanceEndsAt: true,
      },
    });
  });

  it.each([
    null,
    { ...notice, maintenanceTitle: ' ' },
    { ...notice, maintenanceContent: null },
    { ...notice, maintenanceStartsAt: null },
    { ...notice, maintenanceEndsAt: null },
    { ...notice, maintenanceStartsAt: new Date(now.getTime() + 1) },
    { ...notice, maintenanceEndsAt: now },
    { ...notice, maintenanceEndsAt: new Date(now.getTime() - 1) },
  ])('无设置、草稿、未来与过期公告不展示 %#', async (row) => {
    findFirst.mockResolvedValue(row);
    await expect(service.current(now)).resolves.toBeUndefined();
  });

  it('公告读取异常不会影响兼容性元数据或暴露异常', async () => {
    findFirst.mockRejectedValue(new Error('internal'));
    const controller = new MetaController(new ConfigService(), undefined, undefined, service);
    const meta = await controller.getMeta();
    expect(meta).toHaveProperty('contractVersion');
    expect(meta).toHaveProperty('mobileCompatibility');
    expect(meta).not.toHaveProperty('maintenanceNotice');
  });
});
