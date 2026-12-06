// @vitest-environment node
import { commitTransaction, createLocalReq, getPayload, initTransaction, killTransaction, Payload } from 'payload'
import config from '@/payload.config'
import { lockRow } from '@/lib/db-lock'

import { describe, it, beforeAll, afterAll, expect, vi } from 'vitest'

// afterCommit runs its task once the request's transaction has committed — never inside it. A task
// that locks a row the transaction holds (the "is the event full" recount after a sign-up) would
// otherwise wait for the request that waits for it, and the row stays locked for good. That is what
// happened in the dev server when a second copy of the module didn't know about the commit hook.

let payload: Payload
const STAMP = Date.now()

const withTimeout = <T,>(p: Promise<T>, ms = 4000) =>
  Promise.race([p, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('deadlock: timed out')), ms))])

describe('afterCommit', () => {
  let muni: { id: number }

  /** A task in a transaction of its own that locks the same municipality row. */
  const lockingTask = (order: string[]) => async () => {
    const own = await createLocalReq({}, payload)
    await initTransaction(own)
    try {
      await lockRow(own, 'municipalities', muni.id)
      order.push('task')
      await commitTransaction(own)
    } catch (error) {
      await killTransaction(own)
      throw error
    }
  }

  const inLockedTransaction = async (
    schedule: (req: Awaited<ReturnType<typeof createLocalReq>>) => Promise<void>,
    order: string[],
  ) => {
    const req = await createLocalReq({}, payload)
    await initTransaction(req)
    expect(await lockRow(req, 'municipalities', muni.id)).toBe(true)
    await schedule(req)
    order.push('commit')
    await commitTransaction(req)
  }

  beforeAll(async () => {
    payload = await getPayload({ config: await config })
    muni = await payload.create({
      collection: 'municipalities',
      data: { name: `AfterCommit ${STAMP}`, lat: 49.5, lng: 15.9, eventRadiusKm: 10 } as never,
      overrideAccess: true,
    })
  })

  afterAll(async () => {
    await payload.delete({ collection: 'municipalities', id: muni.id, overrideAccess: true }).catch(() => {})
  })

  it('runs a task that locks the same row only after the commit', async () => {
    const { afterCommit } = await import('@/lib/after-commit')
    const order: string[] = []
    await withTimeout(inLockedTransaction((req) => afterCommit(req, lockingTask(order)), order))
    expect(order).toEqual(['commit', 'task'])
  })

  it('still waits for the commit when the module was loaded a second time (dev server, HMR)', async () => {
    vi.resetModules()
    const fresh = await import('@/lib/after-commit')
    const order: string[] = []
    await withTimeout(inLockedTransaction((req) => fresh.afterCommit(req, lockingTask(order)), order))
    await vi.waitFor(() => expect(order).toEqual(['commit', 'task']))
  })
})
