import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { BoundedRedisQueue, ReconnectRedisWorker } from '../src/redis/redis-queue';
import { withResources } from './e2e-resources';

async function waitUntil(ready: () => Promise<boolean>) {
  const deadline = Date.now() + 20_000;
  while (!(await ready())) {
    assert.ok(Date.now() < deadline, '队列调度未在时限内完成');
    await sleep(50);
  }
}

void withResources(async (resources) => {
  await resources.verify();
  const connection = {
    host: '127.0.0.1',
    port: resources.redisPort,
    db: 0,
    password: resources.redisPassword,
  };
  const name = 'schedule-' + resources.runId;
  const queue = new BoundedRedisQueue(name, { connection });
  const runs: string[] = [];
  const startWorker = () =>
    new ReconnectRedisWorker(
      name,
      async (job) => {
        runs.push(job.name);
        if (job.name === 'retry' && job.attemptsMade === 0) throw new Error('fixture retry');
        return job.name;
      },
      { connection },
    );
  let worker: ReconnectRedisWorker | undefined;
  try {
    // 生产者初始化期间按业务约定快速拒绝，等待只读探针，绝不重放写入。
    await waitUntil(() =>
      queue.getJobCounts().then(
        () => true,
        () => false,
      ),
    );
    worker = startWorker();
    await queue.add('plain', {});
    await queue.add('delayed', {}, { delay: 200 });
    await queue.add('retry', {}, { attempts: 2, backoff: { type: 'fixed', delay: 100 } });
    await waitUntil(async () => (await queue.getCompletedCount()) === 3);
    await worker.close();

    // 两种调度入口在消费者离线时登记。新的 Worker 必须接收首轮并继续创建下一轮。
    const repeat = { pattern: '* * * * * *', tz: 'Asia/Shanghai', limit: 2 };
    await queue.add('legacy', {}, { repeat });
    await queue.upsertJobScheduler('scheduled', repeat);
    await resources.verify();
    worker = startWorker();
    await waitUntil(async () => (await queue.getCompletedCount()) === 7);
    await worker.close();
    const completed = await queue.getCompleted();
    assert.equal(new Set(completed.map((job) => job.id)).size, 7);
    const delayed = completed.find((job) => job.name === 'delayed');
    assert.ok(delayed?.processedOn && delayed.processedOn - delayed.timestamp >= 150);
    assert.equal(completed.find((job) => job.name === 'retry')?.attemptsMade, 2);
    for (const kind of ['legacy', 'scheduled']) {
      const iterations = completed
        .filter((job) => job.name === kind)
        .map((job) => job.opts.repeat?.count);
      assert.deepEqual(iterations.sort(), [1, 2]);
    }
    assert.deepEqual(runs.sort(), [
      'delayed',
      'legacy',
      'legacy',
      'plain',
      'retry',
      'retry',
      'scheduled',
      'scheduled',
    ]);
    assert.equal(await queue.getFailedCount(), 0);
    assert.equal(await queue.count(), 0);
    await resources.verify();
    console.log(
      JSON.stringify({
        event: 'bullmq-scheduling-passed',
        runId: resources.runId,
        completed: completed.length,
      }),
    );
  } finally {
    await worker?.close();
    await queue.close();
  }
}).catch(() => {
  console.error('BullMQ 隔离调度验证失败');
  process.exitCode = 1;
});
