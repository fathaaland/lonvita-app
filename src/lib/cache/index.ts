import { logger, serializeError } from '@/lib/logger'

import { cacheRedis } from './redis'

/**
 * Cache-aside in Redis, for data every request reads and almost nobody changes: the obce, event
 * categories and mikroregiony (namespace `reference`).
 *
 * Versioned instead of deleted: each namespace has a counter (`cache:ver:<ns>`), every entry carries
 * the version it was loaded under, and a change bumps the counter (`invalidateCache`) — every entry of
 * the namespace is stale at once, without listing or scanning keys. An entry loaded while the change
 * was committing carries the old version and is reloaded on the next read; the TTL is the backstop
 * for a bump that never happened (Redis down at the moment of the change).
 *
 * Fail-open both ways: with Redis unreachable `cached` reads the source, and a value that cannot be
 * stored is simply returned. Never for what a decision about money or capacity is made on — those
 * read the primary (lib/db/report-db explains why).
 */

export type CacheNamespace = 'reference'

const versionKey = (namespace: CacheNamespace) => `cache:ver:${namespace}`
/** Hit and miss counters, read and reset every minute by the worker's ops-metrics job. */
export const cacheStatsKey = (namespace: CacheNamespace, outcome: 'hit' | 'miss') => `cache:stats:${namespace}:${outcome}`

/** Not awaited: a counter must never slow a read down, and a lost increment only blurs a ratio. */
const count = (redis: NonNullable<ReturnType<typeof cacheRedis>>, namespace: CacheNamespace, outcome: 'hit' | 'miss') => {
  redis.incr(cacheStatsKey(namespace, outcome)).catch(() => undefined)
}
const entryKey = (namespace: CacheNamespace, key: string) => `cache:${namespace}:${key}`

type Entry<T> = { v: string; d: T }

/** Loads under way in this process, by entry key. */
const inFlight = new Map<string, Promise<unknown>>()

/**
 * Concurrent misses of one entry in one process share a single load — after a bump (invalidateCache)
 * every request of a busy instance would otherwise run the same query at once. Across instances each
 * still loads once, which is cheap for what lives here; a Redis lock would add a wait to every miss.
 */
export function cached<T>(namespace: CacheNamespace, key: string, ttlSeconds: number, load: () => Promise<T>): Promise<T> {
  const id = entryKey(namespace, key)
  const running = inFlight.get(id) as Promise<T> | undefined
  if (running) return running
  const loading = readThrough(namespace, key, ttlSeconds, load).finally(() => inFlight.delete(id))
  inFlight.set(id, loading)
  return loading
}

async function readThrough<T>(namespace: CacheNamespace, key: string, ttlSeconds: number, load: () => Promise<T>): Promise<T> {
  const redis = cacheRedis()
  if (!redis) return load()

  let version = '0'
  try {
    const [storedVersion, raw] = await redis.mget(versionKey(namespace), entryKey(namespace, key))
    version = storedVersion ?? '0'
    if (raw) {
      const entry = JSON.parse(raw) as Entry<T>
      if (entry.v === version) {
        count(redis, namespace, 'hit')
        return entry.d
      }
    }
    count(redis, namespace, 'miss')
  } catch (error) {
    logger.warn('Cache unreadable — reading the source', { event: 'cache.read_failed', namespace, ...serializeError(error) })
    return load()
  }

  const value = await load()
  try {
    // The version read before loading: a change committed meanwhile leaves this entry stale.
    await redis.set(entryKey(namespace, key), JSON.stringify({ v: version, d: value } satisfies Entry<T>), 'EX', ttlSeconds)
  } catch (error) {
    logger.warn('Cache not written', { event: 'cache.write_failed', namespace, ...serializeError(error) })
  }
  return value
}

/** Makes every entry of `namespace` stale. Call after the change has committed (lib/after-commit),
 * or a reader could cache the old rows again under the new version. Never throws. */
export async function invalidateCache(namespace: CacheNamespace): Promise<void> {
  const redis = cacheRedis()
  if (!redis) return
  try {
    await redis.incr(versionKey(namespace))
  } catch (error) {
    // The entries live out their TTL — minutes of an old name or region, not a wrong decision.
    logger.warn('Cache not invalidated', { event: 'cache.invalidate_failed', namespace, ...serializeError(error) })
  }
}
