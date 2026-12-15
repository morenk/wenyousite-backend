import Redis from 'ioredis';
import { ThrottlerRedisStorage } from './throttler-redis.storage';

describe('ThrottlerRedisStorage', () => {
  const redis = { eval: jest.fn() };
  let storage: ThrottlerRedisStorage;

  beforeEach(() => {
    redis.eval.mockReset();
    storage = new ThrottlerRedisStorage(redis as unknown as Redis);
  });

  it('Redis 仍使用毫秒设置窗口，允许请求的 Reset 以整秒返回', async () => {
    redis.eval.mockResolvedValue([1, 9_500]);

    await expect(storage.increment('client-1', 10_000, 3, 0, 'default')).resolves.toEqual({
      totalHits: 1,
      timeToExpire: 10,
      isBlocked: false,
      timeToBlockExpire: 0,
    });
    expect(redis.eval).toHaveBeenCalledWith(
      expect.stringContaining("redis.call('INCR', KEYS[1])"),
      1,
      'throttle:default:client-1',
      10_000,
    );
  });

  it('超过限制时沿用当前窗口作为阻止剩余时间', async () => {
    redis.eval.mockResolvedValue([4, 8_000]);

    await expect(storage.increment('client-1', 10_000, 3, 60_000, 'auth')).resolves.toEqual({
      totalHits: 4,
      timeToExpire: 8,
      isBlocked: true,
      timeToBlockExpire: 8,
    });
  });

  it.each([
    [60_000, 60],
    [59_999, 60],
    [1_001, 2],
    [1_000, 1],
    [999, 1],
    [1, 1],
    [0, 0],
    [-1, 0],
    [-2, 0],
  ])('PTTL 为 %i 毫秒时，最后一次允许及首次拒绝均返回 %i 秒', async (pttl, seconds) => {
    redis.eval.mockResolvedValueOnce([3, pttl]).mockResolvedValueOnce([4, pttl]);
    const hit = () => storage.increment('login', 60_000, 3, 60_000, 'default');
    await expect(hit()).resolves.toEqual({
      totalHits: 3,
      timeToExpire: seconds,
      isBlocked: false,
      timeToBlockExpire: 0,
    });
    await expect(hit()).resolves.toEqual({
      totalHits: 4,
      timeToExpire: seconds,
      isBlocked: true,
      timeToBlockExpire: seconds,
    });
    expect(redis.eval).toHaveBeenCalledTimes(2);
    expect(redis.eval).toHaveBeenCalledWith(
      expect.stringContaining("redis.call('PEXPIRE', KEYS[1], ARGV[1])"),
      1,
      'throttle:default:login',
      60_000,
    );
  });

  it('limit=0 不阻止请求，无过期时间时不会返回负秒数', async () => {
    redis.eval.mockResolvedValue([100, -1]);

    await expect(storage.increment('client-1', 10_000, 0, 60_000, 'disabled')).resolves.toEqual({
      totalHits: 100,
      timeToExpire: 0,
      isBlocked: false,
      timeToBlockExpire: 0,
    });
  });
});
