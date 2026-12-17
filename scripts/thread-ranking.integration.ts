import { assertIsolatedEnvironment, verifyIsolatedEnvironment } from './e2e-guard';
assertIsolatedEnvironment();
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { PrismaClient } from '@prisma/client';
import { createCache } from 'cache-manager';
import { CacheService } from '../src/redis/cache.service';
import { createCacheStore } from '../src/redis/redis-cache';
import type { RedisConnectionOptions } from '../src/redis/redis-connection';
import { ThreadQueryService } from '../src/threads/thread-query.service';
import { ThreadAccessService } from '../src/access/thread-access.service';
import { PostingPolicyService } from '../src/access/posting-policy.service';
import Redis from 'ioredis';
import { PrismaService } from '../src/prisma/prisma.service';
import { RedisService } from '../src/redis/redis.service';
import { ThreadRankingService } from '../src/threads/thread-ranking.service';
import { SMART_SCORE_ZSET, SMART_SCORE_READY } from '../src/threads/thread-smart-score';

async function verifyCacheInvalidation(connection: Redis, options: RedisConnectionOptions, revision: string) {
  const manager = createCache({ stores: [createCacheStore(options)] });
  const cache = new CacheService(manager);
  const id = randomUUID();
  const list = cache.buildKey('threads', 'list', id);
  const nested = list + '::page';
  const detail = cache.buildKey('thread', id);
  const other = 'other:' + list;
  const set = list + ':set';
  const unrelated = JSON.stringify({ value: id, expires: 1 });
  const version = SMART_SCORE_READY + ':revision';
  try {
    // 同一 Redis 中已有非 JSON 榜单版本和其他业务数据，失效时不能反序列化或清理它们。
    assert.equal(await connection.get(version), revision);
    for (const key of [list, nested, detail]) await cache.set(key, { id }, 60_000);
    assert.equal(await connection.exists(list, nested, detail), 3);
    await connection.set(other, unrelated);
    await connection.sadd(set, id);

    await cache.delByPattern(list + '*');

    assert.equal(await connection.exists(list, nested), 0, '换榜后应能删除所有匹配的字符串缓存');
    assert.deepEqual(await cache.get(detail), { id });
    assert.equal(await connection.sismember(set, id), 1);
    assert.equal(await connection.get(other), unrelated);
    assert.equal(await connection.get(version), revision);
    assert.equal(await connection.get('e2e:ownership'), process.env.E2E_RUN_ID);
  } finally {
    await manager.disconnect();
    await connection.del(list, nested, detail, other, set);
  }
}

async function verifyRankedPages(
  db: PrismaClient,
  redis: RedisService,
  ranking: ThreadRankingService,
  ownerId: string,
  viewerId: string,
) {
  const blocked = await db.user.create({
    data: { username: 'blocked_' + randomUUID(), email: randomUUID() + '@ranking.invalid', password: 'unused' },
  });
  await db.userBlock.create({ data: { blockerId: blocked.id, blockedId: viewerId } });
  const ids = Array.from({ length: 1100 }, (_, i) => 'page-' + (1100 - i));
  await db.thread.createMany({
    data: ids.map((id, i) => ({
      id, title: id, ownerId, published: true, status: i % 16 === 0 ? 'CLOSED' : 'RECRUITING',
    })),
  });
  await db.thread.createMany({ data: [
    { id: 'draft', ownerId, published: false },
    { id: 'deleted', ownerId, published: true, deletedAt: new Date() },
    { id: 'private', ownerId, published: true, visibility: 'PRIVATE' },
    { id: 'blocked', ownerId: blocked.id, published: true },
  ] });
  await db.threadMember.create({
    data: { threadId: 'private', userId: viewerId, playerMarked: true },
  });
  const order = ['draft', 'deleted', 'private', 'blocked', ...ids];
  await redis.replaceRanking(SMART_SCORE_ZSET, SMART_SCORE_READY, order);

  // 保留真实 Prisma 查询，在回表前模拟一次可见性变化并记录完整卡片的实际行数。
  let withdraw: string | undefined;
  let cardRows = 0;
  const prisma = db.$extends({
    query: {
      thread: {
        async findMany({ args, query }) {
          if (args.include && withdraw) {
            await db.thread.update({ where: { id: withdraw }, data: { published: false } });
            withdraw = undefined;
          }
          const rows = await query(args);
          if (args.include) cardRows += rows.length;
          return rows;
        },
      },
    },
  }) as unknown as PrismaService;
  const service = new ThreadQueryService(
    prisma, new ThreadAccessService(prisma), redis, new CacheService(createCache()),
    new PostingPolicyService(prisma), ranking,
  );
  const home = await service.findAll({}, viewerId);
  assert.deepEqual(home.items.map((row) => row.id), ids.slice(0, 20));
  assert.deepEqual(home.pagination, { hasMore: true, cursor: '20' });
  assert.equal(cardRows, 20);
  cardRows = 0;
  const deep = await service.findAll({ cursor: '1000' }, viewerId);
  assert.deepEqual(deep.items.map((row) => row.id), ids.slice(1000, 1020));
  assert.deepEqual(deep.pagination, { hasMore: true, cursor: '1020' });
  assert.equal(cardRows, 20);
  const closedIds = ids.filter((_, index) => index % 16 === 0);
  const filtered = await service.findAll({ status: 'CLOSED', cursor: '40' }, viewerId);
  const last = await service.findAll({ status: 'CLOSED', cursor: filtered.pagination.cursor! }, viewerId);
  assert.deepEqual([...filtered.items, ...last.items].map((row) => row.id), closedIds.slice(40));
  assert.deepEqual(last.pagination, { hasMore: false, cursor: null });
  const playing = await service.findAll({ filter: 'playing' }, viewerId);
  assert.deepEqual(playing.items.map((row) => row.id), ['private']);
  const anonymous = await service.findAll({ limit: 2 });
  assert.deepEqual(anonymous.items.map((row) => row.id), ['blocked', ids[0]]);

  cardRows = 0;
  withdraw = ids[0];
  const rechecked = await service.findAll({ limit: 2 }, viewerId);
  assert.deepEqual(rechecked.items.map((row) => row.id), [ids[1], ids[2]]);
  assert.equal(cardRows, 2);
  const next = await service.findAll({ limit: 2, cursor: rechecked.pagination.cursor! }, viewerId);
  assert.deepEqual(next.items.map((row) => row.id), [ids[3], ids[4]]);
}

async function main() {
  await verifyIsolatedEnvironment();
  assert.equal(process.env.THREAD_RANKING_TEST_ENV, 'test');
  const base = new URL(process.env.DATABASE_URL!);
  const redisHost = process.env.REDIS_HOST!;
  for (const host of [base.hostname, redisHost]) assert(['127.0.0.1', 'localhost', '::1'].includes(host));
  const database = `wenyousite_ranking_test_${randomUUID().replaceAll('-', '')}`;
  const adminUrl = new URL(base); adminUrl.pathname = '/postgres';
  const testUrl = new URL(base); testUrl.pathname = `/${database}`;
  const admin = new PrismaClient({ datasourceUrl: adminUrl.toString() });
  const db = new PrismaClient({ datasourceUrl: testUrl.toString() });
  const options = { host: redisHost, port: Number(process.env.REDIS_PORT), db: 0, password: process.env.REDIS_PASSWORD };
  const connection = new Redis(options);
  const redis = new RedisService(connection);
  const ranking = new ThreadRankingService(db as unknown as PrismaService, redis);
  let created = false;
  try {
    assert.equal(await connection.get('e2e:ownership'), process.env.E2E_RUN_ID);
    // full 链中的 HTTP 实例已停止；本套件只重建自己的排行榜投影，保留身份键及无关数据。
    await connection.del(SMART_SCORE_ZSET, SMART_SCORE_READY, `${SMART_SCORE_READY}:revision`);
    await admin.$executeRawUnsafe(`CREATE DATABASE "${database}"`); created = true;
    execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], {
      env: { ...process.env, DATABASE_URL: testUrl.toString(), DIRECT_DATABASE_URL: testUrl.toString() }, stdio: 'pipe',
    });
    const owner = await db.user.create({ data: { email: 'owner@example.invalid', username: '楼主', password: 'unused' } });
    const player = await db.user.create({ data: { email: 'player@example.invalid', username: '玩家', password: 'unused' } });
    for (const id of ['active', 'popular', 'tie-a', 'tie-b', 'old']) {
      await db.thread.create({ data: {
        id, ownerId: owner.id, title: id, published: true,
        publishedAt: new Date(id === 'old' ? '2026-01-01' : '2026-09-01'),
        viewCount: id === 'popular' ? 999999 : 3, likeCount: id === 'popular' ? 10000 : 0,
        tipTotal: id === 'popular' ? 999999999n : 0n,
        subthreads: { create: { id: `${id}-sub`, title: '正文' } },
        members: { create: { userId: player.id, playerMarked: true } },
      } });
    }
    await db.post.create({ data: {
      threadId: 'active', subthreadId: 'active-sub', authorId: player.id, floorNumber: 1, content: '玩家参与创作',
    } });
    await redis.hset('thread:active:stats', 'views', 9);
    const [first, second] = await Promise.all([ranking.ensureReady(), ranking.ensureReady()]);
    assert.equal(first.size, 5);
    assert(first.revision);
    assert.deepEqual(first, second);
    await verifyCacheInvalidation(connection, options, first.revision);
    assert.deepEqual(await redis.zrevrange(SMART_SCORE_ZSET, 0, -1), ['active', 'tie-b', 'tie-a', 'popular', 'old']);
    assert.equal((await db.thread.findUniqueOrThrow({ where: { id: 'active' } })).viewCount, 9);
    await connection.del(SMART_SCORE_ZSET, SMART_SCORE_READY, `${SMART_SCORE_READY}:revision`, ...['active', 'popular', 'tie-a', 'tie-b', 'old'].map((id) => `thread:${id}:stats`));
    await ranking.ensureReady();
    assert.deepEqual(await redis.hgetall('thread:popular:stats'), {
      views: '999999', replies: '0', likes: '10000', tips: '999999999',
      createdAt: String((await db.thread.findUniqueOrThrow({ where: { id: 'popular' } })).createdAt.getTime()),
    });
    assert.equal(await redis.hget('thread:active:stats', 'replies'), '1');
    await db.post.updateMany({ where: { threadId: 'active' }, data: { deletedAt: new Date() } });
    await db.thread.update({ where: { id: 'popular' }, data: { deletedAt: new Date() } });
    await ranking.rebuild();
    assert.deepEqual(await redis.zrevrange(SMART_SCORE_ZSET, 0, -1), ['tie-b', 'tie-a', 'active', 'old']);
    await redis.del(SMART_SCORE_ZSET);
    assert.equal((await ranking.ensureReady()).size, 4);
    assert.equal(await redis.zcard(SMART_SCORE_ZSET), 4);
    const original = redis.zaddMultiWithExpiry.bind(redis);
    redis.zaddMultiWithExpiry = async () => { throw new Error('injected staging failure'); };
    await assert.rejects(ranking.rebuild(), /injected staging failure/);
    assert.equal(await redis.zcard(SMART_SCORE_ZSET), 4, '失败不得暴露空或部分排序');
    await redis.del(SMART_SCORE_READY);
    await assert.rejects(ranking.ensureReady(), (error: any) => error.getStatus() === 503);
    redis.zaddMultiWithExpiry = original;
    assert.equal((await ranking.ensureReady()).size, 4);
    const state = await ranking.ensureReady();
    const sameIds = await redis.zrevrange(SMART_SCORE_ZSET, 0, -1);
    await redis.replaceRanking(SMART_SCORE_ZSET, SMART_SCORE_READY, sameIds.reverse());
    const swapped = await ranking.ensureReady();
    assert.equal(swapped.size, state.size);
    assert.notEqual(swapped.revision, state.revision);
    assert.equal(await redis.get(SMART_SCORE_READY), String(state.size));
    await redis.zrem(SMART_SCORE_ZSET, sameIds[0]);
    const restored = await ranking.ensureReady();
    assert.equal(restored.size, state.size);
    assert.notEqual(restored.revision, swapped.revision);
    await verifyRankedPages(db, redis, ranking, owner.id, player.id);
    console.log('Ranking database recovery, stats, ordering, coalescing and failure checks passed');
  } finally {
    await db.$disconnect();
    if (created) await admin.$executeRawUnsafe(`DROP DATABASE "${database}"`);
    await admin.$disconnect();
    await connection.del(SMART_SCORE_ZSET, SMART_SCORE_READY, `${SMART_SCORE_READY}:revision`, ...['active', 'popular', 'tie-a', 'tie-b', 'old'].map((id) => `thread:${id}:stats`));
    await connection.quit();
  }
}
void main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
