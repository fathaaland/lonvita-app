// @vitest-environment node
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest'

// Resend is the provider, not what's under test: what reaches it, and when, is.
const { batchSend } = vi.hoisted(() => ({ batchSend: vi.fn() }))
vi.mock('resend', () => ({
  Resend: class {
    batch = { send: batchSend }
  },
}))

import { processEmailBatchJob } from '../../worker/src/processors/email.processor'

import type { EmailBatchJobData } from '@/lib/queue/contracts'

const STAMP = Date.now()

const batch = (people: number[], tag: string): EmailBatchJobData => ({
  subject: 'Oznámení',
  body: '<p>…</p>',
  recipients: people.map((n) => ({ to: `batch-${n}-${STAMP}@test.local`, key: `batch-${tag}-${n}-${STAMP}` })),
})

const sentTo = (call: number) =>
  (batchSend.mock.calls[call][0] as { to: string[] }[]).map((email) => email.to[0])

describe('E-mail batch job (one Resend request for up to a hundred people)', () => {
  beforeAll(() => {
    process.env.RESEND_API_KEY ??= 're_test'
    process.env.RESEND_FROM_EMAIL ??= 'info@test.local'
  })

  beforeEach(() => {
    batchSend.mockReset().mockImplementation(async (emails: unknown[]) => ({
      data: { data: emails.map((_, i) => ({ id: `msg-${i}` })), errors: [] },
      error: null,
    }))
  })

  it('sends each person their own message in one request, with an idempotency key', async () => {
    expect(await processEmailBatchJob(batch([1, 2, 3], 'one'), { jobId: `j-one-${STAMP}` })).toEqual({
      sent: 3,
      skipped: 0,
      rejected: 0,
    })
    expect(batchSend).toHaveBeenCalledTimes(1)
    expect(sentTo(0)).toEqual([1, 2, 3].map((n) => `batch-${n}-${STAMP}@test.local`))
    expect(batchSend.mock.calls[0][1]).toMatchObject({ batchValidation: 'permissive', idempotencyKey: expect.any(String) })
  })

  it('a rerun sliced differently leaves out whoever already got it', async () => {
    await processEmailBatchJob(batch([1, 2], 'rerun'), { jobId: `j-rerun-a-${STAMP}` })
    const result = await processEmailBatchJob(batch([1, 2, 3], 'rerun'), { jobId: `j-rerun-b-${STAMP}` })
    expect(result).toEqual({ sent: 1, skipped: 2, rejected: 0 })
    expect(sentTo(1)).toEqual([`batch-3-${STAMP}@test.local`])

    // Everyone had it: no request at all.
    expect(await processEmailBatchJob(batch([1, 2, 3], 'rerun'), { jobId: `j-rerun-c-${STAMP}` })).toEqual({
      sent: 0,
      skipped: 3,
      rejected: 0,
    })
    expect(batchSend).toHaveBeenCalledTimes(2)
  })

  it('an address Resend refuses drops out alone and is not retried', async () => {
    batchSend.mockResolvedValueOnce({
      data: { data: [{ id: 'msg-0' }], errors: [{ index: 1, message: 'Invalid `to` field' }] },
      error: null,
    })
    expect(await processEmailBatchJob(batch([1, 2], 'refused'), { jobId: `j-refused-${STAMP}` })).toEqual({
      sent: 1,
      skipped: 0,
      rejected: 1,
    })
    expect(await processEmailBatchJob(batch([1, 2], 'refused'), { jobId: `j-refused-2-${STAMP}` })).toMatchObject({
      skipped: 2,
    })
  })

  it('a throttled or failed request marks nobody, so the retry sends to everyone', async () => {
    batchSend.mockResolvedValueOnce({ data: null, error: { name: 'rate_limit_exceeded', message: 'Too many requests' } })
    await expect(processEmailBatchJob(batch([1, 2], 'retry'), { jobId: `j-retry-${STAMP}` })).rejects.toThrow()
    expect(await processEmailBatchJob(batch([1, 2], 'retry'), { jobId: `j-retry-${STAMP}` })).toEqual({
      sent: 2,
      skipped: 0,
      rejected: 0,
    })
  })

  it("a recipient's own subject, body and headers (the tips digest) reach Resend as theirs", async () => {
    const own = {
      ...batch([1, 2], 'own'),
      recipients: [
        { to: `own-1-${STAMP}@test.local`, key: `batch-own-1-${STAMP}`, subject: 'Pro jedničku', body: '<p>1</p>', headers: { 'List-Unsubscribe': '<https://x/1>' } },
        { to: `own-2-${STAMP}@test.local`, key: `batch-own-2-${STAMP}` },
      ],
    }
    await processEmailBatchJob(own, { jobId: `j-own-${STAMP}` })
    const [first, second] = batchSend.mock.calls[0][0] as { subject: string; html: string; headers?: Record<string, string> }[]
    expect(first.subject).toBe('Pro jedničku')
    expect(first.html).toContain('<p')
    expect(first.headers).toEqual({ 'List-Unsubscribe': '<https://x/1>' })
    expect(second.subject).toBe('Oznámení')
    expect(second.headers).toBeUndefined()
  })
})
