import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { CreateNotificationCampaignDto } from './dto/notification-campaign.dto';
import { SendSystemNotificationDto } from './dto/send-system-notification.dto';

const pipe = new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true });
const campaign = {
  title: '维护安排',
  content: '将于今晚维护',
  scheduledAt: new Date().toISOString(),
};
const userId = 'c000000000000000000000001';

describe('管理员站内通知契约', () => {
  it('用户标题、来源与投递计划的公开字段对生成客户端可见', () => {
    const { schemas } = JSON.parse(readFileSync('contracts/openapi.json', 'utf8')).components;
    for (const key of ['title', 'campaignId']) {
      const payload = schemas.NotificationPayloadResponseDto;
      expect(payload.properties[key]).toMatchObject({ type: 'string', nullable: true });
      expect(payload.required).not.toContain(key);
    }
    const response = schemas.NotificationCampaignResponseDto;
    for (const key of [
      'audience',
      'destinationType',
      'destinationId',
      'startedAt',
      'sentAt',
      'canceledAt',
      'failureMessage',
    ]) {
      expect(response.properties).toHaveProperty(key);
      expect(response.required).not.toContain(key);
    }
    expect(schemas.AdminRecipientCountResponseDto.properties).toHaveProperty('thread');
    expect(schemas.AdminSystemNotificationHistoryResponseDto.properties).toHaveProperty('source');
  });

  it('即时请求使用开放对象，避免 Dart 将内联属性和任意键混合生成错误的 Builder', () => {
    const { schemas } = JSON.parse(readFileSync('contracts/openapi.json', 'utf8')).components;
    const payload = schemas.SendSystemNotificationDto.properties.payload;
    expect(payload).toMatchObject({ type: 'object', additionalProperties: true });
    expect(payload).not.toHaveProperty('properties');
    expect(payload).not.toHaveProperty('allOf');
    expect(payload.description).toContain('title');
    expect(schemas.NotificationPayloadResponseDto.properties.title).toMatchObject({
      type: 'string', nullable: true,
    });
  });

  it.each([
    { recipientIds: [] },
    { recipientIds: null },
    { recipientIds: [''] },
    { recipientIds: [userId, null] },
    { recipientIds: 'user' },
    { conditions: null },
    { conditions: [] },
    { conditions: { role: [] } },
    { conditions: { role: null } },
    { conditions: { roles: ['ADMIN'] } },
    { content: '   ' },
    { content: '文'.repeat(1001) },
    { payload: '标题' },
    { payload: { title: 1 } },
    { payload: { title: '  ' } },
    { payload: { title: '题'.repeat(61) } },
  ])('拒绝不完整的即时发送输入 %#，不能退化为广播', async (entry) => {
    await expect(
      pipe.transform(
        { content: '正文', ...entry },
        {
          type: 'body',
          metatype: SendSystemNotificationDto,
        },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it.each([
    { title: ' ' },
    { content: '\n \t' },
    { audience: null },
    { audience: [] },
    { audience: { roles: [] } },
    { audience: { roles: null } },
    { audience: { recipientIds: [userId] } },
    { destinationType: 'THREAD' },
    { destinationId: userId },
    { destinationType: 'THREAD', destinationId: 'invalid' },
  ])('拒绝不完整的计划输入 %#，不能退化为广播或无目标发送', async (entry) => {
    await expect(
      pipe.transform(
        { ...campaign, ...entry },
        {
          type: 'body',
          metatype: CreateNotificationCampaignDto,
        },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('保留全站、无标题即时通知及自定义数据', async () => {
    const direct = { content: '正文', payload: { kind: 'maintenance' } };
    await expect(
      pipe.transform(direct, { type: 'body', metatype: SendSystemNotificationDto }),
    ).resolves.toMatchObject(direct);
    await expect(
      pipe.transform(
        { ...campaign, audience: {} },
        {
          type: 'body',
          metatype: CreateNotificationCampaignDto,
        },
      ),
    ).resolves.toMatchObject(campaign);
  });
});
