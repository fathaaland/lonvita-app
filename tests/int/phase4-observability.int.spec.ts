// @vitest-environment node
import { getPayload, Payload } from 'payload'
import config from '@/payload.config'

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { cached } from '@/lib/cache'
import { setCacheRedisForTests, type CacheStore } from '@/lib/cache/redis'
import { currentJobTrace, setQueueTraceSource } from '@/lib/queue/trace'
import { getEmailQueue, getHeavyQueue, getQueue, getSmsQueue } from '@/lib/queue/queues'

import { processOpsMetricsJob } from '../../worker/src/processors/ops-metrics.processor'

const TRACE = '0123456789abcdef0123456789abcdef-0123456789abcdef-1'

describe('Trace context on jobs (lib/queue/trace)', () => {
  afterEach(() => setQueueTraceSource(() => ({})))

  it('carries the active sentry-trace and baggage', () => {
    setQueueTraceSource(() => ({ 'sentry-trace': TRACE, baggage: 'sentry-trace_id=0123' }))
    expect(currentJobTrace()).toEqual({ sentryTrace: TRACE, baggage: 'sentry-trace_id=0123' })
  })

  it('carries nothing without a trace, and never throws', () => {
    expect(currentJobTrace()).toBeUndefined()
    setQueueTraceSource(() => {
      throw new Error('sdk not ready')
    })
    expect(currentJobTrace()).toBeUndefined()
  })

  it('puts the trace on the job the queue gets', async () => {
    setQueueTraceSource(() => ({ 'sentry-trace': TRACE }))
    const add = vi.spyOn(getEmailQueue(), 'add').mockResolvedValue(undefined as never)
    const { enqueueEmail } = await import('@/lib/queue/queues')
    await enqueueEmail({ to: 'a@test.local', subject: 's', body: 'b' } as never)
    expect(add.mock.calls[0][1]).toMatchObject({ trace: { sentryTrace: TRACE } })
    add.mockRestore()
  })
})

describe('Cache hit/miss counters (lib/cache)', () => {
  afterEach(() => setCacheRedisForTests(undefined))

  it('counts a miss, then a hit', async () => {
    const data = new Map<string, string>()
    const store = {
      mget: async (...keys: string[]) => keys.map((k) => data.get(k) ?? null),
      set: async (k: string, v: string) => (data.set(k, v), 'OK'),
      incr: async (k: string) => {
        const n = Number(data.get(k) ?? 0) + 1
        data.set(k, String(n))
        return n
      },
    } as unknown as CacheStore
    setCacheRedisForTests(store)
    await cached('reference', 'k', 60, async () => 1)
    await cached('reference', 'k', 60, async () => 1)
    await new Promise((r) => setTimeout(r, 0))
    expect(data.get('cache:stats:reference:miss')).toBe('1')
    expect(data.get('cache:stats:reference:hit')).toBe('1')
  })
})

describe('Ops metrics job (worker processors/ops-metrics)', () => {
  let payload: Payload
  beforeAll(async () => {
    payload = await getPayload({ config: await config })
    for (const queue of [getQueue(), getEmailQueue(), getSmsQueue(), getHeavyQueue()]) {
      vi.spyOn(queue, 'getJobCounts').mockResolvedValue({ waiting: 3, active: 1, delayed: 0, failed: 2 })
      vi.spyOn(queue, 'getJobs').mockResolvedValue([{ timestamp: Date.now() - 90_000 }] as never)
    }
  })
  afterAll(() => vi.restoreAllMocks())

  it('measures sign-ups, the outbox and every queue, and logs one line', async () => {
    expect(payload).toBeTruthy()
    const result = await processOpsMetricsJob()
    expect(result.registrationsLast5Min).toEqual(expect.any(Number))
    expect(result.outboxOldestSeconds === null || typeof result.outboxOldestSeconds === 'number').toBe(true)
    expect(Object.keys(result.queues ?? {})).toHaveLength(4)
    const email = Object.values(result.queues ?? {})[0]
    expect(email).toMatchObject({ waiting: 3, active: 1, failed: 2 })
    expect(email.oldestWaitingSeconds).toBeGreaterThanOrEqual(90)
  })

  it('a queue that does not answer leaves the database numbers', async () => {
    vi.spyOn(getQueue(), 'getJobCounts').mockRejectedValueOnce(new Error('redis down'))
    const result = await processOpsMetricsJob()
    expect(result.queues).toBeNull()
    expect(result.registrationsLast5Min).toEqual(expect.any(Number))
  })
})
