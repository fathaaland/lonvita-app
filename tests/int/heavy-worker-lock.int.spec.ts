// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest'

import { heavyWorkerOptions, workerOptions } from '@/lib/queue/options'

describe('Lock of the heavy queue (lib/queue/options)', () => {
  afterEach(() => {
    delete process.env.WORKER_HEAVY_LOCK_MS
  })

  it('holds a job five minutes by default, with the same renewal and stall settings as the rest', () => {
    expect(heavyWorkerOptions()).toEqual({ ...workerOptions, lockDuration: 300_000 })
  })

  it('WORKER_HEAVY_LOCK_MS sets another — never below the other queues\' 60 s', () => {
    process.env.WORKER_HEAVY_LOCK_MS = '600000'
    expect(heavyWorkerOptions().lockDuration).toBe(600_000)
    process.env.WORKER_HEAVY_LOCK_MS = '5000'
    expect(heavyWorkerOptions().lockDuration).toBe(300_000)
    process.env.WORKER_HEAVY_LOCK_MS = 'five minutes'
    expect(heavyWorkerOptions().lockDuration).toBe(300_000)
  })
})
