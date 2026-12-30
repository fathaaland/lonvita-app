import { createHash } from 'node:crypto'

import { UnrecoverableError } from 'bullmq'
import { Resend } from 'resend'

import { renderEmail } from '@/lib/email/layout'
import { legalAttachment } from '@/lib/legal-html'
import { logger } from '@/lib/logger'
import { EMAIL_BATCH_MAX } from '@/lib/queue/contracts'
import { emailsAlreadySent, markEmailsSent } from '@/lib/queue/email-sent-marker'
import { recordEmailUsage } from '@/lib/usage/email-usage'

import { getWorkerPayload } from '../runtime/payload'

import { ProviderRateLimitedError, withTimeout } from '../runtime/provider-errors'

import type { EmailBatchJobData, EmailBatchJobResult, EmailJobData, EmailJobResult } from '@/lib/queue/contracts'

type QueueJobContext = {
  jobId?: string
  attemptsMade?: number
  /** Off for a send whose content changes between tries (a password reset mints a new token each
   * time — the first e-mail's link no longer works). */
  idempotent?: boolean
}

/**
 * Resend keeps an idempotency key a day and rejects it for a request whose body differs. A queue's
 * job ids restart whenever Redis loses its counter, so `lonvita-<jobId>` alone could meet an older,
 * different e-mail and fail every try. The key carries a fingerprint of what is sent: a retry of
 * the same job is the same request and stays protected against a double send; other content never
 * collides.
 */
export const idempotencyKeyFor = (jobId: string, parts: (string | null | undefined)[]): string =>
  `lonvita-${jobId}-${createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 24)}`

let resendClient: Resend | null = null

/** One send, however slow Resend is — a hung request would otherwise hold a slot of the queue. */
const SEND_TIMEOUT_MS = 20_000

function getResendClient(): Resend {
  if (!resendClient) {
    const apiKey = process.env.RESEND_API_KEY
    if (!apiKey) {
      throw new Error('RESEND_API_KEY is not set - cannot send email')
    }
    resendClient = new Resend(apiKey)
  }

  return resendClient
}

function getFromAddress(from?: string): string {
  const resolved = from ?? process.env.RESEND_FROM_EMAIL
  if (!resolved) {
    throw new Error('RESEND_FROM_EMAIL is not set - cannot determine sender')
  }

  return resolved
}

function normalizeRecipients(to: string | string[]): string[] {
  return Array.isArray(to) ? to : [to]
}

/**
 * A rejected address or content says the same thing on every try, so the job is given up at once. An
 * invalid API key also comes as `validation_error` ("API key is invalid"), but nothing is wrong with
 * the e-mail: it goes through once the key is replaced, so it keeps its tries.
 */
const isRejectedForGood = (error: { name: string; message: string; statusCode?: number | null }): boolean =>
  error.name === 'validation_error' && error.statusCode !== 401 && !/\bapi key\b/i.test(error.message)

export const processEmailJob = async (payload: EmailJobData, context?: QueueJobContext): Promise<EmailJobResult> => {
  const { to, subject, body, replyTo, from, headers, legalDocuments } = payload
  const recipients = normalizeRecipients(to)
  const fromAddress = getFromAddress(from)

  logger.info('E-mail send started', {
    event: 'email.send_started',
    jobId: context?.jobId,
    subject,
    to: recipients,
    from: fromAddress,
    attempt: (context?.attemptsMade ?? 0) + 1,
  })

  const resend = getResendClient()
  const { data, error } = await withTimeout(
    resend.emails.send(
      {
        from: fromAddress,
        to: recipients,
        subject,
        html: renderEmail(subject, body),
        ...(replyTo ? { reply_to: replyTo } : {}),
        ...(headers ? { headers } : {}),
        ...(legalDocuments?.length
          ? {
              attachments: legalDocuments.map(legalAttachment).map(({ filename, html }) => ({
                filename,
                content: Buffer.from(html, 'utf8'),
                contentType: 'text/html; charset=utf-8',
              })),
            }
          : {}),
      },
      // Resend keeps the key a day: a retry after a timeout or a worker restart mid-send — the
      // e-mail may have gone out already — is answered with the first send instead of a second one.
      context?.jobId && context.idempotent !== false
        ? {
            idempotencyKey: idempotencyKeyFor(context.jobId, [
              fromAddress,
              recipients.join(','),
              subject,
              body,
              replyTo,
              // Only when there are any, so the keys of the e-mails without them stay as they were.
              ...(headers ? [JSON.stringify(headers)] : []),
              ...(legalDocuments?.length ? [legalDocuments.join(',')] : []),
            ]),
          }
        : undefined,
    ),
    SEND_TIMEOUT_MS,
    'Resend',
  )

  if (error?.name === 'rate_limit_exceeded') {
    logger.warn('E-mail send throttled by Resend', {
      event: 'email.rate_limited',
      jobId: context?.jobId,
    })
    throw new ProviderRateLimitedError(`Resend error: ${error.message}`, 2_000)
  }

  if (error) {
    // Carries `from` because the rejections that actually happen are about the sender: an
    // unverified domain, or a sandboxed account that may only write to its own owner.
    logger.error('E-mail send rejected', {
      event: 'email.send_rejected',
      jobId: context?.jobId,
      subject,
      to: recipients,
      from: fromAddress,
      providerError: error.message,
      providerErrorName: error.name,
    })
    // E.g. a reserved test domain like example.com, or a malformed address.
    if (isRejectedForGood(error)) throw new UnrecoverableError(`Resend error: ${error.message}`)
    throw new Error(`Resend error: ${error.message}`)
  }

  if (!data?.id) {
    logger.error('E-mail sent without a message ID', {
      event: 'email.send_without_message_id',
      jobId: context?.jobId,
      subject,
      to: recipients,
    })
    throw new Error('Resend returned no message ID - treating as failure')
  }

  logger.info('E-mail send succeeded', {
    event: 'email.send_succeeded',
    jobId: context?.jobId,
    subject,
    to: recipients,
    messageId: data.id,
  })
  // About an obec's event — on its overview of who mails how much. Resend's message id is the send's own.
  if (payload.usage) await recordEmailUsage(await getWorkerPayload(), payload.usage, recipients.length, `email-${data.id}`)

  return {
    messageId: data.id,
    accepted: recipients,
  }
}

/**
 * A broadcast's batch (EmailBatchJobData) in one request to Resend's batch endpoint. Who already got
 * this broadcast (an earlier run, sliced differently) is left out by their key; the rest go out in
 * one request whose idempotency key covers exactly them, so a retry after a lost answer is answered
 * with the first send. Permissive validation: an address Resend refuses (a reserved test domain, a
 * malformed one) drops out of the batch on its own instead of failing everyone else's e-mail with it.
 */
export const processEmailBatchJob = async (
  payload: EmailBatchJobData,
  context?: QueueJobContext,
): Promise<EmailBatchJobResult> => {
  const { subject, body, replyTo, from, recipients } = payload
  if (recipients.length > EMAIL_BATCH_MAX) {
    throw new UnrecoverableError(`Batch of ${recipients.length} e-mails, Resend takes at most ${EMAIL_BATCH_MAX}`)
  }
  const fromAddress = getFromAddress(from)

  const sentBefore = await emailsAlreadySent(recipients.flatMap((r) => (r.key ? [r.key] : [])))
  const pending = recipients.filter((r) => !(r.key && sentBefore.has(r.key)))
  const skipped = recipients.length - pending.length
  if (pending.length === 0) return { sent: 0, skipped, rejected: 0 }

  logger.info('E-mail batch send started', {
    event: 'email.batch_started',
    jobId: context?.jobId,
    subject,
    recipients: pending.length,
    skipped,
    attempt: (context?.attemptsMade ?? 0) + 1,
  })

  const resend = getResendClient()
  const { data, error } = await withTimeout(
    resend.batch.send(
      pending.map((r) => {
        // A digest's recipient carries their own content (EmailBatchRecipient); a broadcast's shares it.
        const ownSubject = r.subject ?? subject
        return {
          from: fromAddress,
          to: [r.to],
          subject: ownSubject,
          html: renderEmail(ownSubject, r.body ?? body),
          ...(replyTo ? { replyTo } : {}),
          ...(r.headers ? { headers: r.headers } : {}),
        }
      }),
      {
        batchValidation: 'permissive',
        ...(context?.jobId
          ? {
              idempotencyKey: idempotencyKeyFor(context.jobId, [
                fromAddress,
                pending.map((r) => r.to).join(','),
                subject,
                body,
                replyTo,
                // Each one's own content, when any — the same people with other content never collide.
                ...pending.flatMap((r) =>
                  r.subject || r.body || r.headers ? [JSON.stringify([r.subject, r.body, r.headers])] : [],
                ),
              ]),
            }
          : {}),
      },
    ),
    SEND_TIMEOUT_MS,
    'Resend',
  )

  if (error?.name === 'rate_limit_exceeded') {
    logger.warn('E-mail batch throttled by Resend', { event: 'email.rate_limited', jobId: context?.jobId })
    throw new ProviderRateLimitedError(`Resend error: ${error.message}`, 2_000)
  }
  if (error || !data) {
    logger.error('E-mail batch rejected', {
      event: 'email.batch_rejected',
      jobId: context?.jobId,
      subject,
      recipients: pending.length,
      from: fromAddress,
      providerError: error?.message,
      providerErrorName: error?.name,
    })
    if (error && isRejectedForGood(error)) throw new UnrecoverableError(`Resend error: ${error.message}`)
    throw new Error(`Resend error: ${error?.message ?? 'no response data'}`)
  }

  const rejected = data.errors ?? []
  if (rejected.length > 0) {
    logger.error('E-mail batch: some addresses refused', {
      event: 'email.batch_partially_rejected',
      jobId: context?.jobId,
      subject,
      from: fromAddress,
      refused: rejected.map((e) => ({ to: pending[e.index]?.to, providerError: e.message })),
    })
  }
  // Refused ones are marked too — they would be refused again on every rerun.
  await markEmailsSent(pending.flatMap((r) => (r.key ? [r.key] : [])))

  logger.info('E-mail batch send succeeded', {
    event: 'email.batch_succeeded',
    jobId: context?.jobId,
    subject,
    sent: pending.length - rejected.length,
    rejected: rejected.length,
  })
  // About an obec's event — on its overview of who mails how much. The first message id names the send.
  const firstId = data.data?.[0]?.id
  if (payload.usage && firstId) {
    await recordEmailUsage(await getWorkerPayload(), payload.usage, pending.length - rejected.length, `email-batch-${firstId}`)
  }
  return { sent: pending.length - rejected.length, skipped, rejected: rejected.length }
}
