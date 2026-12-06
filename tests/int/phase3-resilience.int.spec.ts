// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { setCacheRedisForTests, type CacheStore } from '@/lib/cache/redis'
import { REPLAY_SECONDS, withIdempotency } from '@/lib/idempotency'
import { emailQueueOverloaded, resetSheddingCache, SHEDDING_TTL_MS } from '../../worker/src/runtime/shedding'

/** SET NX / GET / DEL with expiry — what lib/idempotency uses. */
function fakeRedis() {
  const data = new Map<string, { value: string; expiresAt: number }>()
  let now = 0
  const live = (key: string) => {
    const entry = data.get(key)
    if (entry && entry.expiresAt <= now) data.delete(key)
    return data.get(key)
  }
  const store = {
    get: async (key: string) => live(key)?.value ?? null,
    set: async (key: string, value: string, _ex: string, seconds: number, nx?: string) => {
      if (nx === 'NX' && live(key)) return null
      data.set(key, { value, expiresAt: now + seconds * 1000 })
      return 'OK'
    },
    del: async (key: string) => (data.delete(key) ? 1 : 0),
  }
  return { store: store as unknown as CacheStore, advance: (ms: number) => (now += ms), data }
}

const KEY = 'a'.repeat(64)
const req = (opts: { key?: string | null; cookie?: string | null } = {}) =>
  new Request('http://localhost/api/events', {
    method: 'POST',
    headers: {
      ...(opts.key === null ? {} : { 'Idempotency-Key': opts.key ?? KEY }),
      ...(opts.cookie === null ? {} : { cookie: opts.cookie ?? 'payload-token=session-1' }),
    },
  })

describe('Idempotency-Key (lib/idempotency)', () => {
  let redis: ReturnType<typeof fakeRedis>
  beforeEach(() => {
    redis = fakeRedis()
    setCacheRedisForTests(redis.store)
  })
  afterEach(() => setCacheRedisForTests(undefined))

  it('runs once; the same request again gets the first answer', async () => {
    let n = 0
    const run = vi.fn(async () => Response.json({ id: ++n }, { status: 201 }))
    const first = await withIdempotency(req(), run)
    const second = await withIdempotency(req(), run)
    expect(run).toHaveBeenCalledTimes(1)
    expect(await first.json()).toEqual({ id: 1 })
    expect(second.status).toBe(201)
    expect(second.headers.get('Idempotent-Replayed')).toBe('true')
    expect(await second.json()).toEqual({ id: 1 })
  })

  it('runs again after the replay window', async () => {
    const run = vi.fn(async () => Response.json({ ok: true }, { status: 201 }))
    await withIdempotency(req(), run)
    redis.advance(REPLAY_SECONDS * 1000)
    await withIdempotency(req(), run)
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('answers 409 while the first one is still running', async () => {
    let release!: () => void
    const slow = () => new Promise<Response>((resolve) => (release = () => resolve(Response.json({}, { status: 201 }))))
    const first = withIdempotency(req(), slow)
    await new Promise((r) => setTimeout(r, 0))
    const second = await withIdempotency(req(), async () => Response.json({}))
    expect(second.status).toBe(409)
    release()
    expect((await first).status).toBe(201)
  })

  it('a failed answer or a throw is not kept — a corrected retry runs', async () => {
    const run = vi.fn(async () => Response.json({ errors: [] }, { status: 400 }))
    await withIdempotency(req(), run)
    await withIdempotency(req(), run)
    expect(run).toHaveBeenCalledTimes(2)
    await expect(withIdempotency(req(), async () => { throw new Error('boom') })).rejects.toThrow('boom')
    expect(redis.data.size).toBe(0)
  })

  it("another session's identical key is its own request", async () => {
    const run = vi.fn(async () => Response.json({}, { status: 201 }))
    await withIdempotency(req({ cookie: 'payload-token=a' }), run)
    await withIdempotency(req({ cookie: 'payload-token=b' }), run)
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('without a key, a session, a well-formed key or Redis it just runs', async () => {
    const run = vi.fn(async () => Response.json({}, { status: 201 }))
    await withIdempotency(req({ key: null }), run)
    await withIdempotency(req({ key: null }), run)
    await withIdempotency(req({ cookie: null }), run)
    await withIdempotency(req({ cookie: null }), run)
    await withIdempotency(req({ key: 'short' }), run)
    await withIdempotency(req({ key: 'short' }), run)
    setCacheRedisForTests(null)
    await withIdempotency(req(), run)
    await withIdempotency(req(), run)
    expect(run).toHaveBeenCalledTimes(8)
  })
})

describe('Load shedding (worker runtime/shedding)', () => {
  afterEach(() => {
    resetSheddingCache()
    vi.unstubAllEnvs()
  })

  it('sheds above EMAIL_BACKLOG_ALERT, reading the queue at most once per TTL', async () => {
    vi.stubEnv('EMAIL_BACKLOG_ALERT', '100')
    const waiting = vi.fn(async () => 150)
    expect(await emailQueueOverloaded(0, waiting)).toBe(true)
    expect(await emailQueueOverloaded(SHEDDING_TTL_MS - 1, waiting)).toBe(true)
    expect(waiting).toHaveBeenCalledTimes(1)
    waiting.mockResolvedValue(10)
    expect(await emailQueueOverloaded(SHEDDING_TTL_MS, waiting)).toBe(false)
  })

  it('sheds nothing when the queue length cannot be read', async () => {
    expect(
      await emailQueueOverloaded(0, async () => {
        throw new Error('redis down')
      }),
    ).toBe(false)
  })
})
