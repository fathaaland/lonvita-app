// @vitest-environment node
import { UnrecoverableError } from 'bullmq'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// Resend is the provider, not what's under test: how its refusals end the job is.
const { send, batchSend } = vi.hoisted(() => ({ send: vi.fn(), batchSend: vi.fn() }))
vi.mock('resend', () => ({
  Resend: class {
    emails = { send }
    batch = { send: batchSend }
  },
}))

import { processEmailBatchJob, processEmailJob } from '../../worker/src/processors/email.processor'

const STAMP = Date.now()

const INVALID_KEY = { name: 'validation_error', message: 'API key is invalid', statusCode: 401 }
const INVALID_KEY_NO_STATUS = { name: 'validation_error', message: 'API key is invalid' }
const INVALID_KEY_REWORDED = { name: 'validation_error', message: 'Unauthorized', statusCode: 401 }
const INVALID_ADDRESS = { name: 'validation_error', message: 'Invalid `to` field.', statusCode: 422 }

const sendOne = () =>
  processEmailJob({ to: `one-${STAMP}@test.local`, subject: 'Zpráva', body: '<p>…</p>' }, { jobId: `one-${STAMP}` })

const sendBatch = () =>
  processEmailBatchJob(
    {
      subject: 'Oznámení',
      body: '<p>…</p>',
      recipients: [{ to: `batch-${STAMP}@test.local`, key: `rejection-${STAMP}` }],
    },
    { jobId: `batch-${STAMP}` },
  )

describe.each([
  ['one e-mail', send, sendOne],
  ['a batch', batchSend, sendBatch],
])('Resend refuses %s', (_, provider, run) => {
  beforeAll(() => {
    process.env.RESEND_API_KEY ??= 're_test'
    process.env.RESEND_FROM_EMAIL ??= 'info@test.local'
  })

  beforeEach(() => {
    provider.mockReset()
  })

  it.each([INVALID_KEY, INVALID_KEY_NO_STATUS, INVALID_KEY_REWORDED])(
    'for an invalid API key: the job keeps its tries (%o)',
    async (refusal) => {
      provider.mockResolvedValue({ data: null, error: refusal })
      const error = await run().catch((e: unknown) => e)
      expect(error).toBeInstanceOf(Error)
      expect(error).not.toBeInstanceOf(UnrecoverableError)
    },
  )

  it('for the address: the job is given up at once', async () => {
    provider.mockResolvedValue({ data: null, error: INVALID_ADDRESS })
    await expect(run()).rejects.toBeInstanceOf(UnrecoverableError)
  })
})
