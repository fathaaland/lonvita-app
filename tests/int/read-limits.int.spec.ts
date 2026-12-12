// @vitest-environment node
import { NextRequest } from 'next/server'
import { getPayload, type Payload } from 'payload'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { GET } from '@/app/(payload)/api/[...slug]/route'
import { boundRead, MAX_READ_DEPTH, MAX_READ_LIMIT } from '@/lib/api/read-bounds'
import { consumeReadLimit, isMeteredRead, normalizeRateLimitPath, READ_RATE_LIMITS } from '@/lib/security/rate-limit'
import config from '@/payload.config'
import { proxy } from '@/proxy'

import { markSecondFactorOn } from '../mfa'

const STAMP = Date.now()

describe('How much one read may return', () => {
  it('"everything" and oversized pages become the largest page', () => {
    for (const limit of [0, -1, 5000, 1.5, 'abc', ['1', '2']]) expect(boundRead({ limit }).limit).toBe(MAX_READ_LIMIT)
    expect(boundRead({ pagination: false })).toEqual({ pagination: false, limit: MAX_READ_LIMIT })
  })

  it('what the app asks for stays as it is', () => {
    expect(boundRead({ limit: 1000, depth: 2 })).toEqual({ limit: 1000, depth: 2 })
    expect(boundRead({ limit: 1, depth: 0 })).toEqual({ limit: 1, depth: 0 })
    expect(boundRead({})).toEqual({})
  })

  it('population stops at the depth the app uses', () => {
    for (const depth of [10, -1, 'x']) expect(boundRead({ depth }).depth).toBe(MAX_READ_DEPTH)
  })
})

describe('The bound over REST', () => {
  let payload: Payload
  const userIds: number[] = []

  const read = async (path: string, token?: string) => {
    const response = await GET(
      new Request(`http://localhost/api/${path}`, { headers: token ? { Authorization: `JWT ${token}` } : {} }),
      { params: Promise.resolve({ slug: path.split('?')[0].split('/') }) },
    )
    return { status: response.status, json: (await response.json()) as { limit: number; docs: unknown[] } }
  }
  const tokenFor = async (role: 'user' | 'admin') => {
    const email = `readbound-${role}-${STAMP}@test.local`
    const user = await payload.create({ collection: 'users', data: { email, password: 'test1234', role }, overrideAccess: true })
    userIds.push(user.id)
    if (role === 'admin') await markSecondFactorOn(payload, user.id)
    return (await payload.login({ collection: 'users', data: { email, password: 'test1234' } })).token as string
  }

  beforeAll(async () => {
    payload = await getPayload({ config: await config })
  }, 120_000)

  afterAll(async () => {
    // The superadmin guard refuses a normal delete of an admin — the test's own rows go directly.
    for (const id of userIds) await payload.db.deleteOne({ collection: 'users', where: { id: { equals: id } } }).catch(() => {})
  })

  it('holds for a signed-out visitor and a signed-in user', async () => {
    expect((await read('events?limit=0&depth=10')).json.limit).toBe(MAX_READ_LIMIT)
    expect((await read('events?limit=0', await tokenFor('user'))).json.limit).toBe(MAX_READ_LIMIT)
    expect((await read('events?limit=5')).json.limit).toBe(5)
  })

  it("leaves the platform admin's overviews and the Local API alone", async () => {
    expect((await read('events?limit=0&depth=0', await tokenFor('admin'))).json.limit).toBe(0)
    const local = await payload.find({ collection: 'event-categories', limit: 0, overrideAccess: false })
    expect(local.limit).toBe(0)
  })
})

describe('Which reads the proxy counts', () => {
  it('the API, disguised paths included', () => {
    expect(isMeteredRead('GET', '/api/events')).toBe(true)
    expect(isMeteredRead('HEAD', '/api/events/12')).toBe(true)
    expect(isMeteredRead('GET', normalizeRateLimitPath('//API/Profiles/'))).toBe(true)
  })

  it('not pages, writes, monitors, files or what the CDN caches', () => {
    expect(isMeteredRead('GET', '/akce/12')).toBe(false)
    expect(isMeteredRead('POST', '/api/events')).toBe(false)
    for (const path of [
      'health',
      'reference',
      'media/file/a.webp',
      'events/upcoming',
      'events/registration-counts',
      'events/12/public',
    ]) {
      expect(isMeteredRead('GET', `/api/${path}`)).toBe(false)
    }
  })
})

describe('The read limit', () => {
  afterEach(() => vi.useRealTimers())

  const store = (count: number) => ({ eval: vi.fn(async () => [count, 42]) }) as never
  const headers = new Headers({ 'x-forwarded-for': '203.0.113.9', cookie: 'payload-token=abc' })

  it('refuses past the session limit and says when to come back', async () => {
    expect((await consumeReadLimit(headers, store(READ_RATE_LIMITS.session.max))).allowed).toBe(true)
    expect(await consumeReadLimit(headers, store(READ_RATE_LIMITS.session.max + 1))).toEqual({ allowed: false, retryAfter: 42 })
  })

  it('a signed-out visitor has only the limit of their address', async () => {
    const signedOut = new Headers({ 'x-forwarded-for': '203.0.113.9' })
    expect((await consumeReadLimit(signedOut, store(READ_RATE_LIMITS.ip.max))).allowed).toBe(true)
    expect((await consumeReadLimit(signedOut, store(READ_RATE_LIMITS.ip.max + 1))).allowed).toBe(false)
  })

  it('the proxy answers 429 once an address is over it', async () => {
    const request = () =>
      new NextRequest('http://localhost/api/events', { headers: { 'x-forwarded-for': `read-limit-${STAMP}` } })
    expect((await proxy(request())).status).toBe(200)
    const results = await Promise.all(Array.from({ length: READ_RATE_LIMITS.ip.max }, () => proxy(request())))
    const refused = results.filter((r) => r.status === 429)
    expect(refused).toHaveLength(1)
    expect(refused[0].headers.get('Retry-After')).toBeTruthy()
  }, 30_000)

  // Last: it leaves the counting paused for this process.
  it('lets reads through when Redis fails, and stops asking it for a while', async () => {
    const broken = { eval: vi.fn(async () => Promise.reject(new Error('down'))) }
    expect((await consumeReadLimit(headers, broken as never)).allowed).toBe(true)
    const asked = broken.eval.mock.calls.length
    expect((await consumeReadLimit(headers, broken as never)).allowed).toBe(true)
    expect(broken.eval.mock.calls.length).toBe(asked)
    vi.useFakeTimers({ now: Date.now() + 31_000 })
    await consumeReadLimit(headers, broken as never)
    expect(broken.eval.mock.calls.length).toBeGreaterThan(asked)
  })
})
