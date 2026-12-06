// @vitest-environment node
import { Queue } from 'bullmq'
import { getPayload } from 'payload'
import config from '@/payload.config'

import { afterAll, describe, expect, it, vi } from 'vitest'

import { JOB_NAMES, JOB_VERSION } from '@/lib/queue/contracts'
import { getEmailQueue } from '@/lib/queue/queues'
import { queueConnectionOptions } from '@/lib/valkey/client'

import { isNewerThanThisWorker } from '../../worker/src/runtime/job-version'
import { spawnQueueWorker } from '../../worker/src/runtime/spawn-worker'

describe('Job contract version (lib/queue/contracts JOB_VERSION)', () => {
  it('a worker runs its own and older jobs, and jobs from before versioning', () => {
    expect(isNewerThanThisWorker({ v: JOB_VERSION })).toBe(false)
    expect(isNewerThanThisWorker({ v: JOB_VERSION - 1 })).toBe(false)
    expect(isNewerThanThisWorker({})).toBe(false)
    expect(isNewerThanThisWorker({ v: JOB_VERSION + 1 })).toBe(true)
  })

  it('every enqueued job carries the version', async () => {
    const add = vi.spyOn(getEmailQueue(), 'add').mockResolvedValue(undefined as never)
    const { enqueueEmail } = await import('@/lib/queue/queues')
    await enqueueEmail({ to: 'a@test.local', subject: 's', body: 'b' } as never)
    expect(add.mock.calls[0][1]).toMatchObject({ v: JOB_VERSION })
    add.mockRestore()
  })

  it('an outbox row keeps the version it was written under when relayed', async () => {
    const payload = await getPayload({ config: await config })
    const { dispatchOutboxRow } = await import('@/lib/outbox')
    const queues = await import('@/lib/queue/queues')
    const add = vi.spyOn(queues.getQueue(), 'add').mockResolvedValue(undefined as never)
    const row = await payload.create({
      collection: 'outbox',
      data: {
        jobType: JOB_NAMES.EVENT_CANCELLED,
        jobId: `version-${Date.now()}`,
        job: { jobType: JOB_NAMES.EVENT_CANCELLED, payload: { eventId: 1, title: 't', userIds: [], registrationIds: [] }, v: JOB_VERSION + 5 },
        attempts: 0,
      } as never,
      overrideAccess: true,
    })
    await dispatchOutboxRow(payload, row as never)
    expect(add.mock.calls[0][1]).toMatchObject({ v: JOB_VERSION + 5 })
    add.mockRestore()
    await payload.delete({ collection: 'outbox', id: row.id, overrideAccess: true })
  })
})

describe('A worker older than the job (worker runtime/spawn-worker)', () => {
  const queueName = `test-job-version-${Date.now()}`
  const queue = new Queue(queueName, { connection: queueConnectionOptions })
  const worker = spawnQueueWorker({ queueName, concurrency: 1 })

  afterAll(async () => {
    await worker.close()
    await queue.obliterate({ force: true })
    await queue.close()
  })

  it('puts it back as delayed, without using up a try', async () => {
    const job = await queue.add(
      JOB_NAMES.SYNC_STATUSES,
      { jobType: JOB_NAMES.SYNC_STATUSES, payload: {}, v: JOB_VERSION + 1 } as never,
      { attempts: 3 },
    )
    let state = await job.getState()
    for (let i = 0; i < 50 && state !== 'delayed'; i++) {
      await new Promise((r) => setTimeout(r, 100))
      state = await job.getState()
    }
    expect(state).toBe('delayed')
    const fresh = await queue.getJob(job.id!)
    expect(fresh?.attemptsMade ?? 0).toBe(0)
  })
})
