import { describe, expect, it } from 'vitest'

import { allForReq } from '@/lib/db-parallel'

const tracker = () => {
  let running = 0
  let peak = 0
  const task = (value: number) => async () => {
    running += 1
    peak = Math.max(peak, running)
    await new Promise((resolve) => setTimeout(resolve, 5))
    running -= 1
    return value
  }
  return { task, peak: () => peak }
}

describe('allForReq', () => {
  it('runs one after another inside a transaction — one pg client takes one query at a time', async () => {
    const t = tracker()
    const result = await allForReq({ transactionID: 'tx-1' }, [t.task(1), t.task(2), t.task(3)])
    expect(result).toEqual([1, 2, 3])
    expect(t.peak()).toBe(1)
  })

  it('runs side by side without a transaction', async () => {
    const t = tracker()
    const result = await allForReq({ transactionID: undefined }, [t.task(1), t.task(2), t.task(3)])
    expect(result).toEqual([1, 2, 3])
    expect(t.peak()).toBe(3)
  })

  it('takes a plain value among the tasks', async () => {
    const [a, b] = await allForReq(undefined, [() => 'cached', async () => 2])
    expect([a, b]).toEqual(['cached', 2])
  })
})
