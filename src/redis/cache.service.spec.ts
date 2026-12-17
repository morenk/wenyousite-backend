import type { default as KeyvRedis, RedisClientType } from '@keyv/redis';
import { Cache } from 'cache-manager';
import { CacheService } from './cache.service';
import { createCacheStore } from './redis-cache';
import { paginate } from '../common/dto/paginated-result';

describe('CacheService', () => {
  const cache = {
    get: jest.fn(),
    set: jest.fn(),
    del: jest.fn(),
    stores: undefined as unknown,
  };
  let service: CacheService;
  let warn: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    cache.stores = undefined;
    service = new CacheService(cache as unknown as Cache);
    jest
      .spyOn(
        (
          service as unknown as {
            logger: {
              warn: (...args: unknown[]) => void;
              debug: (...args: unknown[]) => void;
            };
          }
        ).logger,
        'debug',
      )
      .mockImplementation(() => undefined);
    warn = jest
      .spyOn(
        (service as unknown as { logger: { warn: (...args: unknown[]) => void } }).logger,
        'warn',
      )
      .mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  it('构建统一命名空间的缓存键', () => {
    expect(service.buildKey('thread', 'thread-1')).toBe('cache:thread:thread-1');
  });

  it('透传缓存读写删除及 TTL', async () => {
    cache.get.mockResolvedValue({ id: 'thread-1' });
    cache.set.mockResolvedValue(undefined);
    cache.del.mockResolvedValue(undefined);

    await expect(service.get('cache:thread:thread-1')).resolves.toEqual({ id: 'thread-1' });
    await service.set('cache:thread:thread-1', { id: 'thread-1' }, 5_000);
    await service.del('cache:thread:thread-1');

    expect(cache.set).toHaveBeenCalledWith('cache:thread:thread-1', { id: 'thread-1' }, 5_000);
    expect(cache.del).toHaveBeenCalledWith('cache:thread:thread-1');
  });

  it('递归序列化分页类实例中的 BigInt', async () => {
    cache.set.mockResolvedValue(undefined);
    const result = paginate([{ id: 'thread-1', tipAmount: 12n }], {
      cursor: 'thread-1',
      hasMore: false,
    });

    await service.set('cache:threads:list', result, 5_000);

    expect(cache.set).toHaveBeenCalledWith(
      'cache:threads:list',
      {
        items: [{ id: 'thread-1', tipAmount: '12' }],
        pagination: { cursor: 'thread-1', hasMore: false },
      },
      5_000,
    );
  });

  it('缓存故障降级而不影响业务请求', async () => {
    cache.get.mockRejectedValue(new Error('redis read failed'));
    cache.set.mockRejectedValue(new Error('redis write failed'));
    cache.del.mockRejectedValue(new Error('redis delete failed'));

    await expect(service.get('key')).resolves.toBeUndefined();
    await expect(service.set('key', 'value')).resolves.toBeUndefined();
    await expect(service.del('key')).resolves.toBeUndefined();
    expect(warn.mock.calls.map(([message]) => message)).toEqual([
      '缓存读取失败 reason=cache_unavailable',
      '缓存写入失败 reason=cache_unavailable',
      '缓存删除失败 reason=cache_unavailable',
    ]);
  });

  it('从所有 store 汇总匹配键并并行删除', async () => {
    cache.stores = [
      {
        iterator: async function* () {
          yield ['cache:threads:list:key-1', {}];
          yield ['cache:thread:key-ignored', {}];
          yield ['cache:threads:list:key-2', {}];
        },
      },
      {
        iterator: async function* () {
          yield ['cache:threads:list:key-3', {}];
          yield ['cache:threads:list:key-2', {}];
        },
      },
      {},
    ];
    cache.del.mockResolvedValue(undefined);

    await service.delByPattern('cache:threads:list:*');

    expect(cache.del.mock.calls.map((call) => call[0])).toEqual([
      'cache:threads:list:key-1',
      'cache:threads:list:key-2',
      'cache:threads:list:key-3',
    ]);
  });

  it('Redis 只扫描响应缓存键名，遇到空页继续，扫描失败不部分删除且下次可恢复', async () => {
    const store = createCacheStore({ host: 'example.invalid', port: 12345, db: 0 });
    const adapter = store.store as KeyvRedis<unknown>;
    const client = adapter.client as RedisClientType;
    jest.spyOn(adapter, 'getMasterNodes').mockResolvedValue([client]);
    const scanIterator = jest
      .spyOn(client, 'scanIterator')
      .mockImplementation(async function* () {
        yield ['cache:thread:1', 'other:cache:thread:2'];
        yield [];
        yield ['cache:thread:1', 'cache:thread:3::4'];
      })
      .mockImplementationOnce(async function* () {
        yield ['cache:thread:1'];
        throw new Error('scan failed');
      });
    const iterator = jest.spyOn(store, 'iterator');
    cache.stores = [store];
    cache.del.mockResolvedValue(undefined);

    await service.delByPattern('*');
    expect(cache.del).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith('批量缓存删除失败 reason=cache_unavailable');
    await service.delByPattern('*');
    expect(scanIterator).toHaveBeenCalledWith(
      expect.objectContaining({ MATCH: 'cache:*', TYPE: 'string' }),
    );
    expect(iterator).not.toHaveBeenCalled();
    expect(cache.del.mock.calls).toEqual([['cache:thread:1'], ['cache:thread:3::4']]);
  });

  it('底层 store 不支持 iterator 或遍历失败时安全降级', async () => {
    await expect(service.delByPattern('pattern')).resolves.toBeUndefined();
    cache.stores = [
      {
        iterator: async function* () {
          yield ['pattern-before-failure', {}];
          throw new Error('scan failed');
        },
      },
    ];
    await expect(service.delByPattern('pattern')).resolves.toBeUndefined();
    expect(cache.del).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith('批量缓存删除失败 reason=cache_unavailable');
  });
  it('故障日志不记录凭据、动态缓存键或任意异常正文', async () => {
    cache.get.mockRejectedValue(new Error('redis://password-private-marker@host'));
    cache.set.mockRejectedValue({ message: 'private-marker' });
    await service.get('private-marker');
    await service.set('private-marker', 'private-marker');
    expect(JSON.stringify(warn.mock.calls)).not.toContain('private-marker');
  });

  it('批量删除出现快失败时仍等待同批其它删除结束', async () => {
    cache.stores = [
      {
        iterator: async function* () {
          yield ['a', 1];
          yield ['b', 2];
        },
      },
    ];
    let release!: () => void;
    cache.del.mockImplementation((key: string) =>
      key === 'a'
        ? Promise.reject(new Error('failure'))
        : new Promise<void>((resolve) => {
            release = resolve;
          }),
    );
    let finished = false;
    const result = service.delByPattern('*').then(() => {
      finished = true;
    });
    while (!release) await Promise.resolve();
    expect(finished).toBe(false);
    release();
    await result;
    expect(warn).toHaveBeenCalledWith('批量缓存删除失败 reason=cache_unavailable');
  });
});
