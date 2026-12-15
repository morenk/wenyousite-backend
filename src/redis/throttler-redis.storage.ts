import { Injectable, Inject } from '@nestjs/common';
import { ThrottlerStorage } from '@nestjs/throttler';
import Redis from 'ioredis';

/** 限流存储记录 */
interface ThrottlerStorageRecord {
  totalHits: number;
  timeToExpire: number;
  isBlocked: boolean;
  timeToBlockExpire: number;
}

/** Redis 限流存储：替换默认内存存储，支持多实例部署 */
@Injectable()
export class ThrottlerRedisStorage implements ThrottlerStorage {
  constructor(@Inject('REDIS_CLIENT') private readonly redis: Redis) {}

  async increment(
    key: string,
    ttl: number,           // 窗口大小，毫秒
    limit: number,         // 允许通过的次数，0 表示不阻止
    blockDuration: number, // 毫秒。此实现只阻止到当前固定窗口结束
    throttlerName: string,
  ): Promise<ThrottlerStorageRecord> {
    const redisKey = `throttle:${throttlerName}:${key}`;

    // Lua 脚本保证原子性：先 INCR，若首次则设置 TTL
    const script = `
      local current = redis.call('INCR', KEYS[1])
      if current == 1 then
        redis.call('PEXPIRE', KEYS[1], ARGV[1])
      end
      local ttl = redis.call('PTTL', KEYS[1])
      return { current, ttl }
    `;

    const result = await this.redis.eval(script, 1, redisKey, ttl) as [number, number];
    const totalHits = result[0];
    // Redis 的 PTTL 是毫秒，Nest 直接用这两个剩余时间写入 Reset 和 Retry-After（整秒）。
    const timeToExpire = Math.ceil(Math.max(result[1], 0) / 1000);

    const isBlocked = limit > 0 && totalHits > limit;
    const timeToBlockExpire = isBlocked ? timeToExpire : 0;

    return { totalHits, timeToExpire, isBlocked, timeToBlockExpire };
  }
}
