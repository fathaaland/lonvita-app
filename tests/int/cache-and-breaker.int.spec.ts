// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { cached, invalidateCache } from '@/lib/cache'
import { setCacheRedisForTests, type CacheStore } from '@/lib/cache/redis'
import { BREAKERS, breakerOpenFor, recordBreakerFailure, recordBreakerSuccess } from '@/lib/circuit-breaker'

/** Just enough of Redis for the cache and the breaker, the breaker's script played in JS. */
function fakeRedis() {
  const data = new Map<string, { value: string; expiresAt: number | null }>()
  let now = 0
  const live = (key: string) => {
    const entry = data.get(key)
    if (entry && entry.expiresAt !== null && entry.expiresAt <= now) data.delete(key)
    return data.get(key)
  }
  const store = {
    get: async (key: string) => live(key)?.value ?? null,
    mget: async (...keys: string[]) => keys.map((key) => live(key)?.value ?? null),
    set: async (key: string, value: string, _ex?: string, seconds?: number) => {
      data.set(key, { value, expiresAt: seconds ? now + seconds * 1000 : null })
      return 'OK'
    },
    incr: async (key: string) => {
      const next = Number(live(key)?.value ?? 0) + 1
      data.set(key, { value: String(next), expiresAt: live(key)?.expiresAt ?? null })
      return next
    },
    del: async (key: string) => (data.delete(key) ? 1 : 0),
    pttl: async (key: string) => {
      const entry = live(key)
      if (!entry) return -2
      return entry.expiresAt === null ? -1 : entry.expiresAt - now
    },
    eval: async (_script: string, _n: number, failKey: string, openKey: string, window: string, failures: string, open: string) => {
      const count = await store.incr(failKey)
      if (count === 1) data.get(failKey)!.expiresAt = now + Number(window) * 1000
      if (count >= Number(failures) && !live(openKey)) {
        await store.set(openKey, '1', 'EX', Number(open))
        data.delete(failKey)
        return 1
      }
      return 0
    },
  }
  return { store: store as unknown as CacheStore, advance: (ms: number) => (now += ms), data }
}

describe('Redis cache-aside (lib/cache)', () => {
  let redis: ReturnType<typeof fakeRedis>
  beforeEach(() => {
    redis = fakeRedis()
    setCacheRedisForTests(redis.store)
  })
  afterEach(() => setCacheRedisForTests(undefined))

  it('loads once, then answers from Redis', async () => {
    const load = vi.fn(async () => ({ names: ['Blansko'] }))
    expect(await cached('reference', 'all', 60, load)).toEqual({ names: ['Blansko'] })
    expect(await cached('reference', 'all', 60, load)).toEqual({ names: ['Blansko'] })
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('an invalidation makes every entry of the namespace stale at once', async () => {
    let name = 'Blansko'
    const load = vi.fn(async () => name)
    await cached('reference', 'all', 60, load)
    await cached('reference', 'region:1', 60, load)
    name = 'Brno'
    await invalidateCache('reference')
    expect(await cached('reference', 'all', 60, load)).toBe('Brno')
    expect(await cached('reference', 'region:1', 60, load)).toBe('Brno')
    expect(load).toHaveBeenCalledTimes(4)
  })

  it('a value loaded while a change committed is not trusted afterwards', async () => {
    let name = 'old'
    const load = vi.fn(async () => {
      const read = name
      // The change commits and invalidates while this load is still running.
      name = 'new'
      await invalidateCache('reference')
      return read
    })
    expect(await cached('reference', 'all', 60, load)).toBe('old')
    load.mockImplementation(async () => name)
    expect(await cached('reference', 'all', 60, load)).toBe('new')
  })

  it('expires after its TTL', async () => {
    const load = vi.fn(async () => 1)
    await cached('reference', 'all', 60, load)
    redis.advance(60_000)
    await cached('reference', 'all', 60, load)
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('reads the source when Redis fails, and without Redis at all', async () => {
    setCacheRedisForTests({ mget: async () => Promise.reject(new Error('down')) } as unknown as CacheStore)
    expect(await cached('reference', 'all', 60, async () => 'from db')).toBe('from db')
    setCacheRedisForTests(null)
    expect(await cached('reference', 'all', 60, async () => 'no redis')).toBe('no redis')
    await expect(invalidateCache('reference')).resolves.toBeUndefined()
  })
})

describe('Circuit breaker (lib/circuit-breaker)', () => {
  let redis: ReturnType<typeof fakeRedis>
  beforeEach(() => {
    redis = fakeRedis()
    setCacheRedisForTests(redis.store)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })
  afterEach(() => {
    setCacheRedisForTests(undefined)
    vi.restoreAllMocks()
  })

  it('opens on the configured number of failures, then closes after its time', async () => {
    const { failures, openSeconds } = BREAKERS.nominatim
    for (let i = 0; i < failures - 1; i++) await recordBreakerFailure('nominatim')
    expect(await breakerOpenFor('nominatim')).toBe(0)
    await recordBreakerFailure('nominatim')
    expect(await breakerOpenFor('nominatim')).toBe(openSeconds * 1000)
    redis.advance(openSeconds * 1000)
    expect(await breakerOpenFor('nominatim')).toBe(0)
  })

  it('a success in between starts the count over', async () => {
    const { failures } = BREAKERS.anthropic
    for (let i = 0; i < failures - 1; i++) await recordBreakerFailure('anthropic')
    await recordBreakerSuccess('anthropic')
    await recordBreakerFailure('anthropic')
    expect(await breakerOpenFor('anthropic')).toBe(0)
  })

  it('failures spread wider than the window never open it', async () => {
    const { failures, windowSeconds } = BREAKERS.nominatim
    for (let i = 0; i < failures * 2; i++) {
      await recordBreakerFailure('nominatim')
      if (i % (failures - 1) === failures - 2) redis.advance(windowSeconds * 1000)
    }
    expect(await breakerOpenFor('nominatim')).toBe(0)
  })

  it('stays closed when Redis is missing or failing', async () => {
    setCacheRedisForTests(null)
    for (let i = 0; i < 10; i++) await recordBreakerFailure('nominatim')
    expect(await breakerOpenFor('nominatim')).toBe(0)
    setCacheRedisForTests({ pttl: async () => Promise.reject(new Error('down')), eval: async () => Promise.reject(new Error('down')) } as unknown as CacheStore)
    await recordBreakerFailure('nominatim')
    expect(await breakerOpenFor('nominatim')).toBe(0)
  })
})

describe('Nominatim behind the breaker', () => {
  let redis: ReturnType<typeof fakeRedis>
  beforeEach(() => {
    redis = fakeRedis()
    setCacheRedisForTests(redis.store)
    vi.stubEnv('NOMINATIM_BASE_URL', 'https://nominatim.example.test')
    vi.stubEnv('NOMINATIM_RATE_PER_SECOND', '')
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })
  afterEach(() => {
    setCacheRedisForTests(undefined)
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('5xx answers open it, and then nothing is fetched until it closes', async () => {
    const { fetchNominatim } = await import('@/lib/geo/nominatim')
    const fetchMock = vi.fn(async () => new Response('busy', { status: 503 }))
    vi.stubGlobal('fetch', fetchMock)
    for (let i = 0; i < BREAKERS.nominatim.failures; i++) expect(await fetchNominatim('search', { q: 'Blansko' })).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(BREAKERS.nominatim.failures)
    expect(await fetchNominatim('search', { q: 'Blansko' })).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(BREAKERS.nominatim.failures)
  })

  it('a 400 about our own request does not count', async () => {
    const { fetchNominatim } = await import('@/lib/geo/nominatim')
    vi.stubGlobal('fetch', vi.fn(async () => new Response('bad', { status: 400 })))
    for (let i = 0; i < BREAKERS.nominatim.failures + 2; i++) await fetchNominatim('search', { q: '' })
    expect(await breakerOpenFor('nominatim')).toBe(0)
  })
})
