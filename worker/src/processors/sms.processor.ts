import { UnrecoverableError } from 'bullmq'

import { ProviderRateLimitedError } from '../runtime/provider-errors'

import { checkSmsUsageAlerts } from '@/lib/billing/sms-alerts'
import { isCancellationSmsRequest, smsPartsOf, toSmsText } from '@/lib/billing/sms'
import { claimSmsParts, confirmSmsClaim, dropSmsClaim } from '@/lib/billing/sms-ledger'
import { releaseSmsReservation } from '@/lib/billing/sms-reservations'
import { markSmsSent, wasSmsSent } from '@/lib/billing/sms-sent-marker'
import { logger, serializeError } from '@/lib/logger'
import { readOperationalSwitches } from '@/lib/operational-switches'

import { getWorkerPayload } from '../runtime/payload'

import type { SmsJobData } from '@/lib/queue/contracts'

type QueueJobContext = {
  jobId?: string
  attemptsMade?: number
  /** The job's attempts in all — to tell its last one. */
  attempts?: number
}

/**
 * Sent through BulkGate's Simple API — only ever "akce byla zrušena" (see sendCancellationSms):
 *   POST https://portal.bulkgate.com/api/1.0/simple/transactional
 *   body: JSON application_id, application_token, number, text, unicode, sender_id(_value)
 * `BULKGATE_SENDER_ID` is the sender type (gSystem = BulkGate's own number, the default; gText =
 * an alphanumeric sender like "Lonvita"; gOwn = a verified own number; gProfile = a profile id)
 * and `BULKGATE_SENDER_ID_VALUE` its value.
 *
 * Text goes without diacritics (lib/billing/sms toSmsText), so `unicode` stays off — 160 characters
 * a part instead of 70. `duplicates_check: on` makes BulkGate drop the same text to the same number within 5 minutes, so
 * a retry after a send that went through but whose answer got lost doesn't text anyone twice. What
 * retrying can't fix (missing configuration, a rejected number, bad credentials, no credit) fails
 * the job straight away instead of three times.
 */
const BULKGATE_API = 'https://portal.bulkgate.com/api/1.0/simple/transactional'

type BulkGateSuccess = { data?: { status?: string; sms_id?: string; number?: string } }
type BulkGateError = { type?: string; code?: number; error?: string; detail?: unknown }

/**
 * The parts reserved when the SMS was queued (sendCancellationSms) go back however the job ends — sent,
 * refused by the ledger, or failed for good (a rejected number, its last attempt). Until then a
 * failing SMS keeps holding them, since a retry may still send it.
 */
export const processSmsJob = async (payload: SmsJobData, context?: QueueJobContext): Promise<void> => {
  try {
    // Paused by the platform (globals/OperationalSwitches): the whole SMS queue waits a minute and
    // this job goes back without using up a try — the reservation stays held, nothing is lost.
    if ((await readOperationalSwitches(await getWorkerPayload())).smsPaused) {
      throw new ProviderRateLimitedError('SMS paused (operational switch)', SWITCH_RECHECK_MS)
    }
    await sendSms(payload, context)
  } catch (error) {
    const lastAttempt = context?.attempts !== undefined && (context.attemptsMade ?? 0) + 1 >= context.attempts
    const forGood = error instanceof UnrecoverableError || (lastAttempt && !(error instanceof ProviderRateLimitedError))
    if (forGood) await giveBackReservation(payload)
    throw error
  }
}

/** How often a paused queue looks at the switch again. */
const SWITCH_RECHECK_MS = 60_000

const giveBackReservation = async (payload: SmsJobData) => {
  if (payload.municipalityId !== undefined && payload.overage !== true) {
    await releaseSmsReservation(payload.municipalityId, payload.requestId, smsPartsOf(toSmsText(payload.message)))
  }
}

const sendSms = async (payload: SmsJobData, context?: QueueJobContext): Promise<void> => {
  const applicationId = process.env.BULKGATE_APPLICATION_ID
  const applicationToken = process.env.BULKGATE_APPLICATION_TOKEN
  if (!applicationId || !applicationToken) {
    throw new UnrecoverableError(
      'BULKGATE_APPLICATION_ID / BULKGATE_APPLICATION_TOKEN are not set - cannot send SMS',
    )
  }
  const senderId = process.env.BULKGATE_SENDER_ID || 'gSystem'
  const senderIdValue = process.env.BULKGATE_SENDER_ID_VALUE

  // Only "akce byla zrušena", only on an obec's ledger — whoever queued anything else (an old job of
  // a change or a reminder, a job without its obec) gets nothing sent. Not an error: nothing to retry.
  if (!isCancellationSmsRequest(payload.requestId) || payload.municipalityId === undefined) {
    logger.warn('SMS refused — only a cancellation of an obec is texted', {
      event: 'sms.refused_not_cancellation',
      jobId: context?.jobId,
      requestId: payload.requestId,
    })
    await giveBackReservation(payload)
    return
  }
  const municipalityId = payload.municipalityId

  // Already sent by an earlier attempt of this job (it went out but the job never finished) —
  // nothing to do; the quota record and reservation were handled then.
  if (await wasSmsSent(payload.requestId)) {
    logger.info('SMS already sent, skipped', { event: 'sms.already_sent', jobId: context?.jobId, to: payload.to })
    return
  }

  const text = toSmsText(payload.message)
  const parts = smsPartsOf(text)

  // The obec's last word (lib/billing/sms-ledger): its package, its suspension and its quota as they
  // are now, and the SMS on the ledger before it goes. A ledger that can't be written now means a retry
  // later — never an SMS nobody would be billed for.
  let claim: Awaited<ReturnType<typeof claimSmsParts>>
  try {
    claim = await claimSmsParts(await getWorkerPayload(), {
      municipalityId,
      organizationId: payload.organizationId,
      requestId: payload.requestId,
      parts,
    })
  } catch (error) {
    logger.error('SMS quota not checked — retried', {
      event: 'sms.claim_failed',
      jobId: context?.jobId,
      municipalityId,
      ...serializeError(error),
    })
    throw new Error('SMS quota could not be checked')
  }
  if (claim.decision === 'skip') {
    // Queued as within the quota, refused now: another cancellation used it up first (the quota lock
    // timed out, Redis was away), or the obec lost its package or was suspended meanwhile. The person
    // still has the e-mail and the in-app notice; the obec's admins hear the quota ran out.
    logger.warn('SMS not sent — refused by the obec\'s ledger', {
      event: 'sms.skipped_by_package',
      jobId: context?.jobId,
      municipalityId,
      reason: claim.reason,
    })
    await giveBackReservation(payload)
    if (claim.reason === 'quota_used_up' || claim.reason === 'overage_cap') {
      await checkSmsUsageAlerts(await getWorkerPayload(), municipalityId, new Date())
    }
    return
  }
  const rowId = claim.rowId
  const unclaim = async () => {
    await dropSmsClaim(await getWorkerPayload(), rowId, payload.requestId)
  }

  logger.info('SMS send started', {
    event: 'sms.send_started',
    jobId: context?.jobId,
    to: payload.to,
    attempt: (context?.attemptsMade ?? 0) + 1,
  })

  let res: Response
  try {
    res = await fetch(BULKGATE_API, {
    // A hung request would hold a slot of the SMS queue; timed out, it's retried, and BulkGate's
    // duplicates_check keeps the retry from texting the person twice.
    signal: AbortSignal.timeout(15_000),
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      application_id: applicationId,
      application_token: applicationToken,
      // toE164 gives "+420…"; BulkGate takes the international number without the plus.
      number: payload.to.replace(/^\+/, ''),
      // Already without diacritics when queued (sendCancellationSms); again for a job queued before that.
      text,
      unicode: false,
      sender_id: senderId,
      ...(senderIdValue ? { sender_id_value: senderIdValue } : {}),
      duplicates_check: 'on',
      ...(payload.requestId ? { tag: payload.requestId } : {}),
    }),
    })
  } catch (error) {
    // Timed out or no connection: retried (BulkGate's duplicates_check keeps a retry from texting twice).
    // A timeout may have gone out all the same — its ledger row stays (a retry reuses it, claimSmsParts),
    // so the obec isn't texted for free. Only a request that never left (no connection) gives it back.
    const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')
    if (!timedOut) await unclaim()
    throw error
  }

  const body = (await res.json().catch(() => ({}))) as BulkGateSuccess & BulkGateError
  if (!res.ok || !body.data) {
    // 429 and 5xx are worth another try; any other 4xx (invalid number, unknown identity, no
    // credit, sender not allowed) will be rejected again just the same.
    const retryable = res.status === 429 || res.status >= 500
    logger.error('SMS send rejected', {
      event: 'sms.send_rejected',
      jobId: context?.jobId,
      to: payload.to,
      status: res.status,
      providerErrorCode: body.type,
      providerError: body.error,
      providerErrorDetail: body.detail,
      retryable,
    })
    await unclaim()
    const message = `BulkGate error ${res.status}${body.type ? ` (${body.type})` : ''}: ${body.error ?? 'no details'}`
    if (res.status === 429) throw new ProviderRateLimitedError(message, 5_000)
    throw retryable ? new Error(message) : new UnrecoverableError(message)
  }

  const sent = body.data
  // Straight away, before anything else that can fail or crash — a retry must find it.
  await markSmsSent(payload.requestId)
  logger.info('SMS send succeeded', {
    event: 'sms.send_succeeded',
    jobId: context?.jobId,
    to: payload.to,
    messageSid: sent.sms_id,
    providerStatus: sent.status,
  })

  const db = await getWorkerPayload()
  await confirmSmsClaim(db, rowId, sent.sms_id)
  await giveBackReservation(payload)
  // 80 % / 100 % of the quota (and beyond, by the overage) — its admins hear it once per level and year.
  await checkSmsUsageAlerts(db, municipalityId, new Date())
}
