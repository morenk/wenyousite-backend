import { assertIsolatedEnvironment, verifyIsolatedEnvironment } from './e2e-guard';
assertIsolatedEnvironment();
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import { PrismaClient } from '@prisma/client';
import { JwtService } from '@nestjs/jwt';

const database = new PrismaClient();

function unzip(bytes: Buffer): Map<string, string> {
  const end = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert(end >= 0);
  let offset = bytes.readUInt32LE(end + 16);
  const result = new Map<string, string>();
  for (let index = 0; index < bytes.readUInt16LE(end + 10); index++) {
    const nameLength = bytes.readUInt16LE(offset + 28);
    const name = bytes.subarray(offset + 46, offset + 46 + nameLength).toString();
    const size = bytes.readUInt32LE(offset + 20),
      local = bytes.readUInt32LE(offset + 42);
    const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
    const content = bytes.subarray(start, start + size);
    result.set(
      name,
      (bytes.readUInt16LE(offset + 10) === 8 ? inflateRawSync(content) : content).toString(),
    );
    offset += 46 + nameLength + bytes.readUInt16LE(offset + 30) + bytes.readUInt16LE(offset + 32);
  }
  return result;
}

async function main() {
  await verifyIsolatedEnvironment();
  assert.equal(process.env.THREAD_EXPORT_TEST_ENV, 'test');
  const jwt = new JwtService({ secret: process.env.JWT_ACCESS_SECRET });
  const users = await Promise.all(
    ['owner', 'collaborator', 'outsider', 'hidden'].map((role) =>
      database.user.create({
        data: {
          username: `export_${role}_${randomUUID().slice(0, 8)}`,
          email: `${randomUUID()}@export.invalid`,
          password: 'unused',
        },
      }),
    ),
  );
  const [owner, collaborator, outsider, hidden] = users;
  const thread = await database.thread.create({
    data: {
      ownerId: owner.id,
      title: '隔离导出样本',
      published: true,
      publishedAt: new Date(),
      members: {
        create: [
          { userId: owner.id, role: 'OWNER' },
          { userId: collaborator.id, role: 'COLLABORATOR' },
        ],
      },
      subthreads: { create: { title: '第一分区' } },
    },
    include: { subthreads: true },
  });
  const subthreadId = thread.subthreads[0].id;
  await database.thread.update({
    where: { id: thread.id },
    data: { defaultSubthreadId: subthreadId },
  });
  const body =
    '[wenyousite-align-v1-center]: #\n## 章节\n\n<span data-wenyou-color-v1="#123456">**彩色**</span>\n\n```js\nconst foo_bar = 2 * 3;\n\n# > _ ~\n```\n\n[邀请](/join/abcdefghijklmnop)';
  await database.post.create({
    data: { threadId: thread.id, subthreadId, authorId: owner.id, kind: 'BODY', content: body },
  });
  const floor = await database.post.create({
    data: {
      threadId: thread.id,
      subthreadId,
      authorId: collaborator.id,
      floorNumber: 1,
      content: '可见楼层',
    },
  });
  await database.post.create({
    data: {
      threadId: thread.id,
      subthreadId,
      authorId: owner.id,
      parentPostId: floor.id,
      replyToPostId: floor.id,
      content: '可见回复',
    },
  });
  await database.post.create({
    data: {
      threadId: thread.id,
      subthreadId,
      authorId: hidden.id,
      floorNumber: 2,
      content: 'blocked-secret-sentinel',
    },
  });
  await database.post.create({
    data: {
      threadId: thread.id,
      subthreadId,
      authorId: owner.id,
      floorNumber: 3,
      content: 'deleted-secret-sentinel',
      deletedAt: new Date(),
    },
  });
  for (const user of [owner, collaborator])
    await database.userBlock.create({ data: { blockerId: user.id, blockedId: hidden.id } });
  async function request(userId: string | null, input: unknown, status: number, version6 = false) {
    await verifyIsolatedEnvironment();
    for (let attempt = 0; attempt < 4; attempt++) {
      const response = await fetch(`${process.env.API_BASE}/threads/${thread.id}/export`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(userId
            ? {
                authorization: `Bearer ${jwt.sign({ sub: userId, jti: randomUUID() }, { expiresIn: '10m' })}`,
              }
            : {}),
          ...(version6 ? { 'X-Markdown-Contract-Version': '6' } : {}),
        },
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(30000),
      });
      if (response.status === 429 && attempt < 3) {
        const seconds = Number(response.headers.get('retry-after') ?? 60);
        await response.arrayBuffer();
        await new Promise((done) =>
          setTimeout(
            done,
            Math.max(1, Math.min(60, Number.isFinite(seconds) ? seconds : 60)) * 1000 + 200,
          ),
        );
        continue;
      }
      assert.equal(response.status, status, 'thread-export status');
      if (status !== 200) {
        await response.arrayBuffer();
        return new Map<string, string>();
      }
      assert.equal(response.headers.get('content-type'), 'application/zip');
      assert(response.headers.get('content-disposition')?.includes("filename*=UTF-8''"));
      return unzip(Buffer.from(await response.arrayBuffer()));
    }
    throw new Error('THREAD_EXPORT_RETRY_EXHAUSTED');
  }
  await request(null, { format: 'HTML' }, 401);
  await request(outsider.id, { format: 'HTML' }, 403);
  const html = await request(owner.id, { format: 'HTML', includeMedia: false }, 200, true);
  const page = html.get('隔离导出样本.html');
  assert(page);
  assert(page.includes('text-align:center'));
  assert(page.includes('color:#123456'));
  assert(page.includes('<pre><code>const foo_bar = 2 * 3;'));
  assert(page.includes('回复 @'));
  assert(html.has('identity-sources.json'));
  for (const text of html.values()) {
    assert(!text.includes('abcdefghijklmnop'));
    assert(!text.includes('blocked-secret-sentinel'));
    assert(!text.includes('deleted-secret-sentinel'));
  }
  const text = await request(collaborator.id, { format: 'TXT', includeMedia: false }, 200);
  assert(text.get('隔离导出样本.txt')?.includes('const foo_bar = 2 * 3;\n\n# > _ ~'));
  assert(text.get('隔离导出样本.txt')?.includes('【分区：第一分区】'));
  assert(!text.has('identity-sources.json'));
  const legacy = await request(owner.id, { includeMedia: false }, 200);
  assert(
    legacy.has('隔离导出样本.md') &&
      legacy.has('隔离导出样本.txt') &&
      !legacy.has('隔离导出样本.html'),
  );
  await request(owner.id, { format: 'INVALID' }, 400);
  await database.thread.update({ where: { id: thread.id }, data: { visibility: 'PRIVATE' } });
  await request(outsider.id, { format: 'HTML' }, 404);
  await database.thread.update({ where: { id: thread.id }, data: { published: false } });
  await request(owner.id, { format: 'HTML' }, 404);
  console.log(
    '帖子导出隔离 HTTP 验证通过：HTML/TXT/BOTH、认证/权限、私密/未发布、拉黑/软删除、身份源清单及邀请脱敏。',
  );
}

void main()
  .catch(() => {
    console.error('THREAD_EXPORT_INTEGRATION_FAILED');
    process.exitCode = 1;
  })
  .finally(() => database.$disconnect());
