import { HttpStatus, Injectable } from '@nestjs/common';
import { AuditAction, AuditTargetType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { BusinessException } from '../common/exceptions/business.exception';
import { ErrorCode } from '../common/exceptions/error-codes';
import { AuditService } from '../moderation/audit.service';
import { AdminActor } from '../moderation/admin-policy.service';
import { AdminRequestContext } from '../moderation/moderation.service';
import { UpdateSiteSettingsDto } from './dto/site-settings.dto';

@Injectable()
export class SiteOperationalSettingsService {
  private cached:
    | {
        expiresAt: number;
        registrationPausedUntil: Date | null;
        contentWritesPausedUntil: Date | null;
      }
    | undefined;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  get() {
    return this.prisma.siteOperationalSettings.upsert({
      where: { id: 'default' },
      create: { id: 'default' },
      update: {},
    });
  }

  async assertRequestAllowed(path: string, method: string) {
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) return;
    const registration = path.startsWith('/api/v1/auth/register/');
    const contentPrefixes = [
      '/api/v1/threads',
      '/api/v1/subthreads',
      '/api/v1/posts',
      '/api/v1/drafts',
      '/api/v1/moments',
      '/api/v1/direct-messages',
      '/api/v1/media',
      '/api/v1/stickers',
      '/api/v1/tags',
    ];
    const directMessage =
      method === 'POST' && /^\/api\/v1\/direct-conversations(?:\/[^/]+\/messages)?\/?$/.test(path);
    const contentWrite =
      directMessage ||
      contentPrefixes.some((prefix) => path === prefix || path.startsWith(prefix + '/'));
    if (!registration && !contentWrite) return;
    const settings = await this.pauseState();
    const now = new Date();
    if (
      registration &&
      settings.registrationPausedUntil &&
      settings.registrationPausedUntil > now
    ) {
      throw new BusinessException(
        ErrorCode.REGISTRATION_PAUSED,
        `注册暂时关闭至 ${settings.registrationPausedUntil.toISOString()}`,
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    if (
      contentWrite &&
      settings.contentWritesPausedUntil &&
      settings.contentWritesPausedUntil > now
    ) {
      throw new BusinessException(
        ErrorCode.CONTENT_WRITES_PAUSED,
        `内容写入暂时关闭至 ${settings.contentWritesPausedUntil.toISOString()}`,
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
  }

  async update(actor: AdminActor, dto: UpdateSiteSettingsDto, context: AdminRequestContext) {
    this.assertMaintenanceWindow(dto);
    const data = {
      ...(dto.registrationPausedUntil !== undefined
        ? {
            registrationPausedUntil: dto.registrationPausedUntil
              ? new Date(dto.registrationPausedUntil)
              : null,
          }
        : {}),
      ...(dto.contentWritesPausedUntil !== undefined
        ? {
            contentWritesPausedUntil: dto.contentWritesPausedUntil
              ? new Date(dto.contentWritesPausedUntil)
              : null,
          }
        : {}),
      ...(dto.maintenanceTitle !== undefined
        ? { maintenanceTitle: dto.maintenanceTitle?.trim() || null }
        : {}),
      ...(dto.maintenanceContent !== undefined
        ? { maintenanceContent: dto.maintenanceContent?.trim() || null }
        : {}),
      ...(dto.maintenanceStartsAt !== undefined
        ? {
            maintenanceStartsAt: dto.maintenanceStartsAt ? new Date(dto.maintenanceStartsAt) : null,
          }
        : {}),
      ...(dto.maintenanceEndsAt !== undefined
        ? { maintenanceEndsAt: dto.maintenanceEndsAt ? new Date(dto.maintenanceEndsAt) : null }
        : {}),
    };
    if (!Object.keys(data).length) {
      throw new BusinessException(ErrorCode.BAD_REQUEST, '请提供要更新的设置');
    }
    const result = await this.prisma.$transaction(async (tx) => {
      const expected = dto.expectedUpdatedAt ? new Date(dto.expectedUpdatedAt) : null;
      const settings = expected
        ? (
            await tx.siteOperationalSettings.updateManyAndReturn({
              where: { id: 'default', updatedAt: expected },
              data: { ...data, updatedAt: new Date(Math.max(Date.now(), expected.getTime() + 1)) },
            })
          )[0]
        : await tx.siteOperationalSettings.upsert({
            where: { id: 'default' },
            create: { id: 'default', ...data },
            update: data,
          });
      if (!settings) {
        throw new BusinessException(
          ErrorCode.CONFLICT,
          '设置已变更，请刷新后重试',
          HttpStatus.CONFLICT,
        );
      }
      // 使用写锁内返回的完整记录校验单字段更新，失败时连同设置与审计一起回滚。
      this.assertMaintenanceWindow(settings);
      await this.audit.record(
        {
          actorId: actor.id,
          action: AuditAction.SITE_SETTINGS_UPDATED,
          targetType: AuditTargetType.SITE_SETTINGS,
          targetId: 'default',
          metadata: { changedFields: Object.keys(data) },
          ...context,
        },
        tx,
      );
      return settings;
    });
    this.cached = undefined;
    return result;
  }

  private async pauseState() {
    if (this.cached && this.cached.expiresAt > Date.now()) return this.cached;
    const settings = await this.get();
    this.cached = {
      expiresAt: Date.now() + 5_000,
      registrationPausedUntil: settings.registrationPausedUntil,
      contentWritesPausedUntil: settings.contentWritesPausedUntil,
    };
    return this.cached;
  }

  private assertMaintenanceWindow(dto: {
    maintenanceStartsAt?: string | Date | null;
    maintenanceEndsAt?: string | Date | null;
  }) {
    if (dto.maintenanceStartsAt && dto.maintenanceEndsAt) {
      if (new Date(dto.maintenanceStartsAt) >= new Date(dto.maintenanceEndsAt)) {
        throw new BusinessException(ErrorCode.BAD_REQUEST, '维护结束时间必须晚于开始时间');
      }
    }
  }
}
