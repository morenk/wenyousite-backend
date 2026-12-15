import { assertIsolatedEnvironment, verifyIsolatedEnvironment } from './e2e-guard';
assertIsolatedEnvironment();

import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { randomBytes, randomUUID } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { PrismaClient } from '@prisma/client';
import * as argon2 from 'argon2';

type Data = Record<string, any>;
type Headers = Record<string, string>;
const db = new PrismaClient({ log: [] });
const fixtures = JSON.parse(
  readFileSync(join(__dirname, 'fixtures/admin-delivery-consumer.json'), 'utf8'),
);
const campaignPath = '/admin/notification-campaigns';
const directPath = '/admin/notifications/system';
const settingsPath = '/admin/operations/settings';

async function call(
  path: string,
  headers: Headers,
  body?: unknown,
  status = 200,
  method = body === undefined ? 'GET' : 'POST',
) {
  await pause(145);
  const response = await fetch(process.env.API_BASE + path, {
    method,
    headers: { ...headers, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
    redirect: 'error',
  });
  assert.equal(
    response.status,
    status,
    method + ' ' + path.split('?')[0] + ' HTTP ' + response.status,
  );
  const result = (await response.json()) as Data;
  return { data: result.data, response };
}

async function adminLogin(email: string, password: string, mailbox: string, elevate: boolean) {
  const challenge = async (path: string, headers: Headers, body?: unknown) => {
    const before = new Set(readdirSync(mailbox));
    const issued = await call(path + '/challenge', headers, body, 200, 'POST');
    const message = readdirSync(mailbox)
      .filter((name) => !before.has(name))
      .map((name) => JSON.parse(readFileSync(join(mailbox, name), 'utf8')))
      .find((mail) => mail.to === email);
    const code = String(message?.html).match(/>([0-9]{6})</)?.[1];
    assert(code, '本轮隔离验证码缺失');
    const verified = await call(path + '/verify', headers, {
      challengeId: issued.data.challengeId,
      code,
    });
    return { ...verified, issued: issued.response };
  };
  const { response, data, issued } = await challenge(
    '/admin/auth',
    {},
    { account: email, password },
  );
  const headers = {
    cookie: response.headers
      .getSetCookie()
      .map((value) => value.split(';')[0])
      .join('; '),
    'x-csrf-token': data.csrfToken,
  };
  const stepUp = elevate ? await challenge('/admin/auth/step-up', headers) : undefined;
  return { headers, issued, stepUp: stepUp?.issued };
}

function rateHeader(response: Response, name: string) {
  const raw = response.headers.get(name);
  assert.match(raw ?? '', /^(0|[1-9][0-9]*)$/);
  return Number(raw);
}

function allowedWindow(response: Response, limit: number) {
  assert.equal(rateHeader(response, 'X-RateLimit-Limit'), limit);
  const remaining = rateHeader(response, 'X-RateLimit-Remaining');
  const reset = rateHeader(response, 'X-RateLimit-Reset');
  assert(remaining < limit);
  assert(reset >= 1 && reset <= 60);
  assert(!response.headers.has('Retry-After'));
  return { remaining, reset };
}

function retrySeconds(response: Response, reset: number, startedAt: number) {
  const retry = rateHeader(response, 'Retry-After');
  // 定时从首次发出请求之前开始，向上取整后给出包含网络耗时的保守下界。
  const elapsed = Math.ceil((performance.now() - startedAt) / 1000);
  const minimum = Math.max(1, reset - elapsed);
  if (retry < minimum || retry >= reset || reset > 60) {
    console.error('限流响应秒数', retry, reset);
  }
  assert(retry >= minimum && retry < reset);
  return retry;
}

/** 空表单由 DTO 拒绝，不尝试密码。这里是全量验证最后一组 HTTP 用例，沿用实际额度，不重置 Redis。 */
async function verifyLoginWindow(
  path: string,
  limit: number,
  success: Response,
  startedAt: number,
) {
  const initial = allowedWindow(success, limit);
  let reset = initial.reset;
  for (let left = initial.remaining; left > 0; left--) {
    const { response } = await call(path, {}, {}, 400);
    const current = allowedWindow(response, limit);
    assert.equal(current.remaining, left - 1);
    assert(current.reset <= reset);
    reset = current.reset;
  }
  const { response } = await call(path, {}, {}, 429);
  assert(retrySeconds(response, initial.reset, startedAt) <= reset);
}

async function verifyRateHeaders(
  startedAt: number,
  login: Response,
  first: Awaited<ReturnType<typeof adminLogin>>,
  second: Awaited<ReturnType<typeof adminLogin>>,
) {
  assert(first.stepUp);
  // 经过至少一秒，不能用固定 60 秒或毫秒倒计时冒充窗口的剩余秒数。
  await pause(1100);
  const { response } = await call(
    '/admin/auth/step-up/challenge',
    second.headers,
    undefined,
    429,
    'POST',
  );
  retrySeconds(response, rateHeader(first.stepUp, 'X-RateLimit-Reset'), startedAt);
  assert.equal(allowedWindow(first.stepUp, 1).remaining, 0);
  const firstLogin = allowedWindow(first.issued, 10);
  assert.equal(allowedWindow(second.issued, 10).remaining, firstLogin.remaining - 1);
  await verifyLoginWindow('/admin/auth/challenge', 10, second.issued, startedAt);
  await verifyLoginWindow('/auth/login', 20, login, startedAt);
}

async function verifyNotice(headers: Headers) {
  const current = (await call(settingsPath, headers)).data;
  const startsAt = new Date(Date.now() - 60000).toISOString();
  const endsAt = new Date(Date.now() + 600000).toISOString();
  const { title, content } = fixtures.maintenanceNotice;
  const patch = {
    expectedUpdatedAt: current.updatedAt,
    maintenanceTitle: title,
    maintenanceContent: content,
    maintenanceStartsAt: startsAt,
    maintenanceEndsAt: endsAt,
  };
  const updated = (await call(settingsPath, headers, patch, 200, 'PATCH')).data;
  await call(settingsPath, headers, patch, 409, 'PATCH');
  await call(settingsPath, headers, { maintenanceStartsAt: endsAt }, 400, 'PATCH');
  const publicMeta = (await call('/meta', {})).data;
  assert.deepEqual(publicMeta.maintenanceNotice, {
    ...fixtures.maintenanceNotice,
    startsAt,
    endsAt,
  });
  assert(!('registrationPausedUntil' in publicMeta) && !('contentWritesPausedUntil' in publicMeta));
  await call(
    settingsPath,
    headers,
    {
      expectedUpdatedAt: updated.updatedAt,
      maintenanceTitle: null,
      maintenanceContent: null,
      maintenanceStartsAt: null,
      maintenanceEndsAt: null,
    },
    200,
    'PATCH',
  );
  assert(!('maintenanceNotice' in (await call('/meta', {})).data));
}

async function verifyDelivery(
  admin: Headers,
  viewer: Headers,
  userId: string,
  ownerId: string,
  blockedId: string,
  deletedId: string,
  administratorId: string,
) {
  const topic = await db.thread.create({
    data: {
      title: fixtures.notification.thread.title,
      published: true,
      publishedAt: new Date(),
      ownerId,
      members: { create: { userId: ownerId, role: 'OWNER' } },
    },
  });
  const body = await db.subthread.create({ data: { threadId: topic.id, title: '正文' } });
  await db.post.create({
    data: {
      threadId: topic.id,
      subthreadId: body.id,
      kind: 'BODY',
      content: '公开说明',
      authorId: ownerId,
    },
  });
  await db.thread.update({ where: { id: topic.id }, data: { defaultSubthreadId: body.id } });
  const threadId = topic.id;
  await db.userBlock.create({ data: { blockerId: blockedId, blockedId: ownerId } });
  const direct = {
    recipientIds: [userId, userId, blockedId, deletedId],
    threadId,
    content: '正文'.repeat(500),
    payload: { title: '定向通知' },
  };
  const sample = fixtures.notification;
  const destination = { destinationType: 'THREAD', destinationId: threadId };
  const preview = { roles: ['USER'], ...destination };
  const campaign = {
    title: sample.payload.title,
    content: sample.content,
    audience: { roles: preview.roles },
    ...destination,
  };
  const schedule = async (at: number) =>
    (
      await call(
        campaignPath,
        admin,
        {
          ...campaign,
          scheduledAt: new Date(at).toISOString(),
        },
        201,
      )
    ).data;
  const list = async (): Promise<Data[]> => (await call('/notifications?type=system', viewer)).data;
  const unread = async (): Promise<number> =>
    (await call('/notifications/unread', viewer)).data.unreadCount;

  await call(directPath, viewer, direct, 403);
  await call(directPath, admin, { ...direct, recipientIds: [] }, 400);
  await call(directPath + '/preview', admin, { ...direct, recipientIds: null }, 400);
  await call(
    campaignPath,
    admin,
    { ...campaign, scheduledAt: new Date().toISOString(), audience: { roles: [] } },
    400,
  );
  await call(campaignPath + '/preview', admin, { ...preview, destinationId: userId }, 404);
  await call(
    campaignPath,
    admin,
    { ...campaign, scheduledAt: new Date().toISOString(), destinationId: userId },
    404,
  );
  await call(directPath, admin, { ...direct, threadId: userId }, 404);
  assert.equal(await unread(), 0);
  const found = (await call('/admin/users/search?q=' + userId, admin)).data;
  assert(found.data.some((item: Data) => item.id === userId));
  const estimated = (await call(directPath + '/preview', admin, direct, 201)).data;
  assert.deepEqual(estimated, { recipientCount: 1, thread: { id: threadId, title: topic.title } });
  const result = (await call(directPath, admin, direct, 201)).data;
  assert.equal(result.recipientCount, 1);
  assert.equal(result.estimatedCount, 1);
  const [first] = await list();
  assert.equal(first.payload.title, direct.payload.title);
  assert.equal(first.content, direct.content);
  const [prefix, uuid, recipient, extra] = first.eventKey.split(':');
  assert.equal(prefix, 'system');
  assert.match(uuid, /^[a-f0-9-]{36}$/);
  assert.equal(recipient, userId);
  assert.equal(extra, undefined);
  const stored = await db.notification.findUniqueOrThrow({ where: { id: first.id } });
  assert.equal(stored.eventKey, first.eventKey);
  assert(!stored.eventKey.includes(administratorId));
  assert.equal(first.target.threadId, threadId);
  assert.equal((await call('/threads/' + first.target.threadId, viewer)).data.id, threadId);
  assert.equal(await unread(), 1);
  await call('/notifications/' + first.id, viewer, { isRead: true }, 200, 'PATCH');
  assert.equal(await unread(), 0);
  const history = (await call(directPath + '/history?source=DIRECT', admin)).data;
  assert.equal(history.source, 'DIRECT');
  assert(
    history.data.some(
      (row: Data) =>
        row.id === first.id && row.isRead && row.payload.title === direct.payload.title,
    ),
  );
  const count = (await call(campaignPath + '/preview', admin, preview, 201)).data;
  assert.deepEqual(count.thread, estimated.thread);
  assert(count.recipientCount > 500, '真实计划必须跨过 500 人分页边界');
  const upcoming = await schedule(Date.now() + 300000);
  await call(campaignPath + '/' + upcoming.id, admin, undefined, 200, 'DELETE');
  await call(campaignPath + '/' + upcoming.id, admin, undefined, 409, 'DELETE');
  const entry = await schedule(Date.now());
  assert.equal(entry.estimatedCount, count.recipientCount);
  assert.equal(entry.destinationId, threadId);
  assert.deepEqual(entry.audience, campaign.audience);
  assert(!('dispatchCursor' in entry));
  // 等待 AppModule 实际调度，不能手动改为已发送来替代投递。
  let delivered: Data | undefined;
  for (let attempt = 0; attempt < 70; attempt++) {
    const next = await db.systemNotificationCampaign.findUniqueOrThrow({ where: { id: entry.id } });
    if (next.status === 'SENT') {
      delivered = next;
      break;
    }
    assert.notEqual(next.status, 'FAILED');
    await pause(1000);
  }
  assert(delivered, '调度器未在 70 秒内投递');
  assert.equal(delivered.recipientCount, count.recipientCount);
  assert.equal(
    await db.notification.count({ where: { campaignId: entry.id } }),
    delivered.recipientCount,
  );
  assert.equal(await db.notification.count({ where: { campaignId: upcoming.id } }), 0);
  assert.equal(
    await db.notification.count({ where: { threadId, userId: { in: [blockedId, deletedId] } } }),
    0,
  );
  const actual = (await list()).find((item) => item.payload?.campaignId === entry.id);
  assert(actual);
  const expected: Data = {
    ...sample,
    id: actual.id,
    userId,
    campaignId: entry.id,
    createdAt: actual.createdAt,
    threadId,
    eventKey: 'campaign:' + entry.id + ':' + userId,
    payload: { ...sample.payload, campaignId: entry.id },
    thread: { ...sample.thread, id: threadId },
    target: { ...sample.target, threadId },
  };
  if (!isDeepStrictEqual(actual, expected)) {
    const fields = [...new Set([...Object.keys(expected), ...Object.keys(actual)])].filter(
      (key) => !isDeepStrictEqual(expected[key], actual[key]),
    );
    console.error('消费样本差异字段', fields.join(','));
  }
  assert.deepEqual(actual, expected);
  assert.equal(await unread(), 1);
  const roleChange = await db.notification.create({
    data: {
      type: 'system',
      fromUserId: ownerId,
      userId,
      threadId,
      eventKey: 'thread-collaborator-role:' + threadId + ':' + userId,
      content: '协作者变更',
      payload: { action: 'thread_collaborator_removed', threadTitle: topic.title },
    },
  });
  const manual = (await call(directPath + '/history', admin)).data.data;
  assert(manual.every((row: Data) => row.id !== roleChange.id));
  assert((await list()).some((item) => item.id === roleChange.id));
  await db.thread.update({ where: { id: threadId }, data: { visibility: 'PRIVATE' } });
  await call(directPath + '/preview', admin, direct, 404);
  await call(campaignPath + '/preview', admin, preview, 404);
  assert.equal(await unread(), 0);
  const hidden = await list();
  assert(!hidden.some((item) => item.id === roleChange.id));
  const unavailable = hidden.find((item) => item.id === actual.id);
  assert(unavailable);
  assert.equal(unavailable.payload.title, sample.payload.title);
  assert.equal(unavailable.content, sample.content);
  assert.equal(unavailable.threadId, null);
  assert.equal(unavailable.thread, null);
  assert.equal(unavailable.target.kind, 'none');
  assert.equal(unavailable.target.state, 'CONTENT_DELETED');
  assert.equal(unavailable.target.threadId, null);
  assert.equal(unavailable.isRead, true);
  await call('/notifications/' + actual.id, viewer, { isRead: false }, 200, 'PATCH');
  assert((await db.notification.findUniqueOrThrow({ where: { id: actual.id } })).isRead);
  await call(directPath, admin, { recipientIds: [userId], content: '兼容旧消息' }, 201);
  const [legacy] = await list();
  assert.equal(legacy.content, '兼容旧消息');
  assert.equal(legacy.target.state, 'NO_TARGET');
  assert.equal(await unread(), 1);
  await call('/notifications/read-all', viewer, undefined, 201, 'POST');
  assert.equal(await unread(), 0);
  await call('/notifications/' + legacy.id, viewer, undefined, 200, 'DELETE');
  assert(!(await list()).some((item) => item.id === legacy.id));
  const event = randomUUID();
  const eventKey = 'system:' + administratorId + ':' + event + ':' + userId;
  const historical = await db.notification.create({
    data: { type: 'system', userId, eventKey, content: '旧版即时通知', isRead: true },
  });
  for (let i = 0; i < 2; i++) {
    const receipt = (await list()).find((row) => row.id === historical.id);
    assert.equal(receipt?.eventKey, 'system:' + event + ':' + userId);
  }
  const original = await db.notification.findUniqueOrThrow({ where: { id: historical.id } });
  assert.equal(original.eventKey, eventKey);
}

async function main() {
  await verifyIsolatedEnvironment();
  assert.equal(process.env.ADMIN_NOTIFICATIONS_TEST_ENV, 'test');
  const root = dirname(process.env.E2E_MANIFEST!);
  const path = process.env.E2E_ADMIN_FIXTURES!;
  assert.equal(path, join(root, 'admin-fixtures.json'));
  const stat = lstatSync(path);
  assert(
    stat.isFile() &&
      !stat.isSymbolicLink() &&
      stat.uid === process.getuid?.() &&
      (stat.mode & 0o777) === 0o600,
  );
  const { runId, mailboxPath } = JSON.parse(readFileSync(path, 'utf8'));
  assert.equal(runId, process.env.E2E_RUN_ID);
  assert.equal(mailboxPath, join(root, 'admin-mailbox'));
  assert.equal(process.env.PREVIEW_MAILBOX_DIR, mailboxPath);
  const password = 'Test!' + randomBytes(24).toString('hex');
  const hash = await argon2.hash(password);
  const account = (role: 'USER' | 'ADMIN' | 'SUPER_ADMIN' = 'USER', deletedAt?: Date) => {
    const username = 'notice_' + randomBytes(6).toString('hex');
    return db.user.create({
      data: { email: username + '@e2e.invalid', username, role, password: hash, deletedAt },
    });
  };
  const supervisor = await account('SUPER_ADMIN');
  const otherAdmin = await account('ADMIN');
  const batchSeed = randomBytes(6).toString('hex');
  let batchUsers: Array<{ id: string }> = [];
  try {
    batchUsers = await db.user.createManyAndReturn({
      data: Array.from({ length: 500 }, (_, index) => {
        const username = 'b' + batchSeed + index;
        return { email: username + '@e2e.invalid', username, password: hash };
      }),
      select: { id: true },
    });
    const [owner, viewer, blocked, deleted] = await Promise.all([
      account(),
      account(),
      account(),
      account('USER', new Date()),
    ]);
    const startedAt = performance.now();
    const first = await adminLogin(supervisor.email, password, mailboxPath, true);
    const second = await adminLogin(otherAdmin.email, password, mailboxPath, false);
    const admin = first.headers;
    const session = await call('/auth/login', {}, { account: viewer.email, password });
    await verifyRateHeaders(startedAt, session.response, first, second);
    const headers = { authorization: 'Bearer ' + session.data.accessToken };
    await verifyNotice(admin);
    await verifyDelivery(
      admin,
      headers,
      viewer.id,
      owner.id,
      blocked.id,
      deleted.id,
      supervisor.id,
    );
    console.log('站务通知真实预览、立即与定时投递、已读、目标失效、私密事件隔离及维护公示通过');
  } finally {
    // 全量套件共享本轮临时实例，回收本用例批量生成的账号并释放管理员席位。
    if (batchUsers.length) {
      const removed = await db.user.deleteMany({
        where: { id: { in: batchUsers.map((row) => row.id) } },
      });
      assert.equal(removed.count, batchUsers.length);
    }
    await db.user.updateMany({
      where: { id: { in: [supervisor.id, otherAdmin.id] } },
      data: { role: 'USER' },
    });
  }
}

void main()
  .catch((error: unknown) => {
    const location =
      error instanceof Error
        ? error.stack?.split('\n').find((line) => line.includes(__filename))
        : undefined;
    const status = error instanceof assert.AssertionError ? String(error.operator) : 'exception';
    if (error instanceof assert.AssertionError && typeof error.actual === 'number') {
      console.error('断言数值', error.actual, error.expected);
    }
    console.error('隔离通知联验失败', location?.match(/:\d+:\d+\)?$/)?.[0], status);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
