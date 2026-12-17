import { verifyIsolatedEnvironment } from './e2e-guard';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { NotificationCampaignService } from '../src/admin/notification-campaign.service';
import { ThreadAccessService } from '../src/access/thread-access.service';
import { NotificationDeliveryService } from '../src/notifications/notification-delivery.service';
import { NotificationEligibilityService } from '../src/notifications/notification-eligibility.service';
import { NotificationProducer } from '../src/notifications/notification.producer';
import { AdminService } from '../src/admin/admin.service';
import { AuditService } from '../src/moderation/audit.service';
import type { MobilePushProducer, MobilePushJob } from '../src/mobile-push/mobile-push.producer';
import type { PrismaService } from '../src/prisma/prisma.service';

/** 仅在后台集成用例新建的独立子库末尾执行。注入故障不依赖线上调度或真实推送。 */
export async function verifyCampaignRecovery(
  db: PrismaClient,
  audit: AuditService,
  actorId: string,
) {
  await verifyIsolatedEnvironment();
  const audience = { role: 'USER' as const, deletedAt: null };
  const existing = await db.user.count({ where: audience });
  const seed = randomBytes(8).toString('hex');
  const rows = Array.from({ length: 1501 - existing }, (_, index) => {
    const username = 'r' + seed.slice(0, 8) + index;
    return {
      id: 'c' + seed + String(index).padStart(8, '0'),
      username,
      email: username + '@admin-console.invalid',
      password: 'unused',
    };
  });
  await db.user.createMany({ data: rows });
  const users = await db.user.findMany({
    where: audience,
    orderBy: { id: 'asc' },
    select: { id: true },
  });
  assert.equal(users.length, 1501);
  const changedIds = users.slice(500, 503).map((row) => row.id);
  assert(changedIds.every((id) => id.startsWith('c' + seed)));
  await verifyDirectAudit(db, actorId, changedIds);
  const data = {
    createdById: actorId,
    title: '分批投递验证',
    content: '分批投递正文',
    audience: { roles: ['USER'] },
    scheduledAt: new Date(Date.now() - 1000),
  };
  const campaign = await db.systemNotificationCampaign.create({ data });
  let writes = 0;
  let injected = false;
  const client = db.$extends({
    query: {
      systemNotificationCampaign: {
        async updateMany({ args, query }) {
          if (args.data.dispatchCursor && ++writes === 2) {
            injected = true;
            throw new Error('模拟写回第二批进度时中断');
          }
          return query(args);
        },
      },
    },
  }) as unknown as PrismaService;
  const enqueued: string[] = [];
  const checkpoints: number[] = [];
  const push = {
    async enqueue(job: MobilePushJob) {
      const ordinal = enqueued.push(job.eventKey);
      if (ordinal === 1 || ordinal === 501) {
        const state = await db.systemNotificationCampaign.findUniqueOrThrow({
          where: { id: campaign.id },
        });
        checkpoints.push(state.recipientCount);
      }
      if (ordinal === 1) throw new Error('模拟设备提醒入队失败');
    },
  } as unknown as MobilePushProducer;
  const delivery = new NotificationDeliveryService(
    client,
    push,
    new NotificationEligibilityService(client, {} as ThreadAccessService),
  );
  const service = new NotificationCampaignService(
    client,
    new NotificationProducer(delivery),
    audit,
  );
  const run = () => Promise.all(Array.from({ length: 4 }, () => service.dispatchDueCampaigns()));
  const state = (id: string) => db.systemNotificationCampaign.findUniqueOrThrow({ where: { id } });
  const expired = new Date(Date.now() - 600_000);
  await run();
  assert(injected, '进度写回故障未触发');
  const partial = await state(campaign.id);
  assert.equal(partial.status, 'SENDING');
  assert.equal(partial.recipientCount, 500);
  assert.equal(partial.dispatchCursor, users[499].id);
  const afterFailure = await db.notification.count({ where: { campaignId: campaign.id } });
  const afterPush = enqueued.length;
  await db.user.updateMany({ where: { id: { in: changedIds } }, data: { role: 'ADMIN' } });
  await db.systemNotificationCampaign.update({
    where: { id: campaign.id },
    data: { lastAttemptAt: expired },
  });
  await run();
  const completed = await state(campaign.id);
  const persisted = await db.notification.count({ where: { campaignId: campaign.id } });
  assert.equal(completed.recipientCount, persisted);
  assert.equal(completed.status, 'SENT');
  assert.equal(afterFailure, 500);
  assert.equal(afterPush, 500);
  assert.equal(persisted, 1498);
  assert.equal(completed.dispatchAttempts, 2);
  assert.deepEqual(checkpoints, [500, 1000]);
  assert.equal(new Set(enqueued).size, 1498);
  assert.equal(enqueued.length, 1498);
  assert.equal(
    await db.notification.count({ where: { campaignId: campaign.id, userId: { in: changedIds } } }),
    0,
  );

  // 旧执行器第 1 批确认后有一人删除。第 2 批连续中断时，转为管理员的 3 人仍有
  // 实存记录，按新角色条件重选后又多写 3 人。更早的队列版仅在全部完成时写回进度。
  for (const { dispatchAttempts, confirmed, storedThrough } of [
    { dispatchAttempts: 1, confirmed: 500, storedThrough: 1000 },
    { dispatchAttempts: 2, confirmed: 500, storedThrough: 1003 },
    { dispatchAttempts: 0, confirmed: 0, storedThrough: 1000 },
  ]) {
    const deleted = confirmed ? 1 : 0;
    const priorPushes: number = enqueued.length;
    const legacy = await db.systemNotificationCampaign.create({
      data: {
        ...data,
        status: 'SENDING',
        dispatchAttempts,
        lastAttemptAt: confirmed ? expired : null,
        dispatchCursor: confirmed ? users[confirmed - 1].id : null,
        recipientCount: confirmed,
      },
    });
    const prefix = 'campaign:' + legacy.id + ':';
    await db.notification.createMany({
      data: users.slice(deleted, storedThrough).map(({ id: userId }) => ({
        type: 'system',
        userId,
        campaignId: legacy.id,
        eventKey: prefix + userId,
        content: data.content,
      })),
    });
    // 仅凭活动外键或前缀不应把无关记录当成进度。
    await db.notification.create({
      data: {
        type: 'system',
        campaignId: legacy.id,
        eventKey: prefix + users[1100].id,
        userId: users[510].id,
        content: '无关历史',
      },
    });
    await run();
    const resumed = await state(legacy.id);
    assert.equal(resumed.status, 'SENT');
    assert.equal(resumed.recipientCount, 1501);
    assert.equal(
      await db.notification.count({ where: { campaignId: legacy.id, userId: users[0].id } }),
      1 - deleted,
    );
    assert.equal(
      await db.notification.count({ where: { campaignId: legacy.id, userId: { in: changedIds } } }),
      3,
    );
    const keys = await db.notification.findMany({
      where: { campaignId: legacy.id },
      select: { userId: true, eventKey: true },
    });
    assert.equal(
      keys.filter((row) => row.eventKey === prefix + row.userId).length,
      users.length - deleted,
    );
    assert.equal(enqueued.length, priorPushes + users.length - storedThrough);
    assert.equal(new Set(enqueued).size, enqueued.length);
  }
}

/** 在同一个已核验的后台子库中注入审计故障。提交后由独立连接确认收件、审计与敏感上下文可见。 */
async function verifyDirectAudit(db: PrismaClient, actorId: string, ids: string[]) {
  const content = '站务审计' + randomBytes(8).toString('hex');
  const dto = { content, recipientIds: [...ids, ids[0]] };
  const ip = '127.0.0.1';
  const totals = async () =>
    Promise.all([
      db.notification.count({ where: { type: 'system', content } }),
      db.auditLog.count({ where: { actorId, action: 'SYSTEM_NOTIFICATION_SENT' } }),
      db.auditSensitiveContext.count({
        where: { audit: { actorId, action: 'SYSTEM_NOTIFICATION_SENT' } },
      }),
    ]);
  const initial = await totals();
  const committed = [initial[0] + ids.length, initial[1] + 1, initial[2] + 1];
  const pushes: string[] = [];
  const samples: number[][] = [];
  const failures: number[][] = [];
  const push = {
    async enqueue(job: MobilePushJob) {
      pushes.push(job.eventKey);
      samples.push(await totals());
      throw new Error('模拟提醒入队失败');
    },
  } as unknown as MobilePushProducer;
  for (const point of ['auditLog', 'auditSensitiveContext', 'none']) {
    const client = db.$extends({
      query: {
        auditLog: {
          async create({ args, query }) {
            if (point === 'auditLog') throw new Error('模拟审计主体写入失败');
            return query(args);
          },
        },
        auditSensitiveContext: {
          async create({ args, query }) {
            if (point === 'auditSensitiveContext') throw new Error('模拟审计上下文写入失败');
            return query(args);
          },
        },
      },
    }) as unknown as PrismaService;
    const delivery = new NotificationDeliveryService(
      client,
      push,
      new NotificationEligibilityService(client, {} as ThreadAccessService),
    );
    const service = new AdminService(
      client,
      new NotificationProducer(delivery),
      new AuditService(client),
    );
    if (point !== 'none') {
      const before = await totals();
      const beforePushes = pushes.length;
      await assert.rejects(service.sendSystemNotification(dto, actorId, ip), /模拟审计/);
      const after = await totals();
      failures.push([...after.map((count, i) => count - before[i]), pushes.length - beforePushes]);
      continue;
    }
    assert.deepEqual(failures, [
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ]);
    assert.deepEqual(await service.sendSystemNotification(dto, actorId, ip), {
      recipientCount: ids.length,
      estimatedCount: ids.length,
    });
    assert.deepEqual(await totals(), committed);
    assert.equal(pushes.length, ids.length);
    assert.equal(new Set(pushes).size, ids.length);
    assert.deepEqual(
      samples,
      ids.map(() => committed),
    );
  }
}
