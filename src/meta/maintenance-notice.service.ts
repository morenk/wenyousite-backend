import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/** 启动元数据的只读投影，不创建默认运行设置，也不读取或暴露任何暂停开关。 */
@Injectable()
export class MaintenanceNoticeService {
  constructor(private readonly prisma: PrismaService) {}

  async current(now = new Date()) {
    let timeout: NodeJS.Timeout | undefined;
    try {
      const row = await Promise.race([
        this.prisma.siteOperationalSettings.findFirst({
          where: {
            id: 'default',
            maintenanceStartsAt: { lte: now },
            maintenanceEndsAt: { gt: now },
          },
          select: {
            maintenanceTitle: true,
            maintenanceContent: true,
            maintenanceStartsAt: true,
            maintenanceEndsAt: true,
          },
        }),
        new Promise<null>((resolve) => {
          timeout = setTimeout(() => resolve(null), 500);
          timeout.unref();
        }),
      ]);
      const title = row?.maintenanceTitle?.trim();
      const content = row?.maintenanceContent?.trim();
      const startsAt = row?.maintenanceStartsAt;
      const endsAt = row?.maintenanceEndsAt;
      if (!title || !content || !startsAt || !endsAt || !(startsAt <= now && now < endsAt)) return;
      return { title, content, startsAt, endsAt };
    } catch {
      // 公告读取失败时保留已有的启动契约及兼容性检查。
      return;
    } finally {
      clearTimeout(timeout);
    }
  }
}
