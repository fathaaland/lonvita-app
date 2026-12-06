import Redis from 'ioredis'

export type CacheStore = Pick<Redis, 'get' | 'mget' | 'set' | 'incr' | 'del' | 'eval' | 'pttl' | 'getdel'>

let client: CacheStore | null | undefined
let override: CacheStore | null | undefined

/**
 * The Redis the cache and the circuit breakers share — one lazy connection per process, none without
 * REDIS_URL (tests, a local run without Redis: everything then goes straight to its source).
 *
 * Short timeouts on purpose: both are optimisations sitting in front of a request. A Redis that stops
 * answering costs a request at most a few hundred ms before it falls back to the database or the
 * provider, never the 20 retries ioredis would otherwise make.
 */
export function cacheRedis(): CacheStore | null {
  if (override !== undefined) return override
  if (client !== undefined) return client
  // CACHE_REDIS=off: the test suite, whose database is rebuilt under ids a cached entry still holds.
  if (!process.env.REDIS_URL || process.env.CACHE_REDIS === 'off') {
    client = null
    return client
  }
  const redis = new Redis(process.env.REDIS_URL, {
    commandTimeout: 500,
    maxRetriesPerRequest: 1,
    retryStrategy: (times: number) => Math.min(times * 100, 2_000),
    // A managed Redis's ACL user may not run INFO (see lib/valkey/client).
    enableReadyCheck: false,
  })
  redis.on('error', () => undefined)
  client = redis
  return client
}

/** For tests: use `store` (null = no Redis) instead of REDIS_URL; undefined goes back to it. */
export const setCacheRedisForTests = (store: CacheStore | null | undefined): void => {
  override = store
}
