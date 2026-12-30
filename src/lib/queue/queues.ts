import { createHash } from 'node:crypto'

import { Queue } from 'bullmq'

import { getCorrelationId } from '@/lib/logger/correlation'
import { currentJobTrace, type JobTrace } from './trace'

import {
  EMAIL_BATCH_MAX,
  EMAIL_QUEUE_NAME,
  HEAVY_QUEUE_NAME,
  JOB_NAMES,
  JOB_VERSION,
  QUEUE_NAME,
  SMS_QUEUE_NAME,
} from './contracts'
import { deliveryJobOptions, queueOptions } from './options'

import type { DeduplicationOptions, DefaultJobOptions } from 'bullmq'
import type {
  AttendanceReminderJobData,
  EmailBatchJobData,
  EmailBatchRecipient,
  EmailJobData,
  EventCancelledJobData,
  EventUpdatedJobData,
  ExportReadyJobData,
  ResidentMessageJobData,
  FeedbackRequestJobData,
  GenerateExportJobData,
  ImportEventsJobData,
  JobName,
  PasswordResetJobData,
  QueueJobEnvelope,
  RegistrationDigestJobData,
  SmsJobData,
} from './contracts'

type AppQueue = Queue<QueueJobEnvelope, unknown, JobName>

const queues = new Map<string, AppQueue>()

const queueNamed = (name: string, defaultJobOptions: DefaultJobOptions = queueOptions.defaultJobOptions): AppQueue => {
  let queue = queues.get(name)
  if (!queue) {
    queue = new Queue<QueueJobEnvelope, unknown, JobName>(name, { ...queueOptions, defaultJobOptions })
    queues.set(name, queue)
  }
  return queue
}

/** The main queue — everything but the e-mails and SMS themselves. */
export const getQueue = (): AppQueue => queueNamed(QUEUE_NAME)

/** E-mails (incl. the delayed 24h reminders) and SMS — see EMAIL_QUEUE_NAME. */
export const getEmailQueue = (): AppQueue => queueNamed(EMAIL_QUEUE_NAME, deliveryJobOptions)
export const getSmsQueue = (): AppQueue => queueNamed(SMS_QUEUE_NAME, deliveryJobOptions)
/** Imports and export rendering — see HEAVY_QUEUE_NAME. */
export const getHeavyQueue = (): AppQueue => queueNamed(HEAVY_QUEUE_NAME)

/**
 * How long an add may take before the caller gives up on it. ioredis queues commands while Redis is
 * unreachable and BullMQ never gives up on them itself, so without this a request (or a hook still
 * holding its transaction) would wait for Redis to come back. The add may still go through once it
 * does — at least once is what the job ids are for.
 */
const ENQUEUE_TIMEOUT_MS = 5_000

const withTimeout = <T>(promise: Promise<T>, ms: number): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Queue unavailable: no answer from Redis within ${ms} ms`)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

export type EnqueueOptions = {
  jobId?: string
  delay?: number
  correlationId?: string
  /** The trace to continue; by default the active one (lib/queue/trace). The outbox passes the
   * trace of the request that wrote the row, not the relay's. */
  trace?: JobTrace
  /** The JOB_VERSION the job was written under, when it was written earlier (an outbox row) — by
   * default this code's own. */
  jobVersion?: number
  deduplication?: DeduplicationOptions
  /** BullMQ priority — see BULK_PRIORITY. Unset is the most urgent. */
  priority?: number
}

/**
 * For e-mails that go to many at once — an announcement to every follower of a circle, the 24h
 * reminders of a full event. The e-mail queue runs at the provider's rate, so 10 000 of them take over
 * an hour; a job without a priority (BullMQ takes those first) — someone's own sign-up confirmation,
 * an approval — is sent next instead of after all of them.
 */
export const BULK_PRIORITY = 10

const enqueueJob = (job: QueueJobEnvelope, options?: EnqueueOptions, queue: AppQueue = getQueue()) => {
  const trace = options?.trace ?? currentJobTrace()
  const traced = {
    ...job,
    v: options?.jobVersion ?? job.v ?? JOB_VERSION,
    correlationId: options?.correlationId ?? getCorrelationId(),
    ...(trace ? { trace } : {}),
  }

  return withTimeout(
    queue.add(job.jobType, traced, {
      ...(options?.jobId ? { jobId: options.jobId } : {}),
      ...(options?.delay ? { delay: options.delay } : {}),
      ...(options?.deduplication ? { deduplication: options.deduplication } : {}),
      ...(options?.priority ? { priority: options.priority } : {}),
    }),
    ENQUEUE_TIMEOUT_MS,
  )
}

export async function enqueueEmail(data: EmailJobData, options?: EnqueueOptions) {
  return enqueueJob({ jobType: JOB_NAMES.SEND_EMAIL, payload: data }, options, getEmailQueue())
}

/**
 * The most jobs one bulk add carries. Each round trip to Redis then holds a bounded command, and a
 * whole circle's announcement (thousands) is a handful of round trips instead of one per person.
 */
export const ENQUEUE_BATCH_SIZE = 500

export type EmailBatchItem = {
  data: EmailBatchJobData
  options?: Pick<EnqueueOptions, 'jobId' | 'priority' | 'correlationId' | 'trace' | 'jobVersion'>
}

/**
 * Many broadcast batches (each one Resend request for up to EMAIL_BATCH_MAX people) in one round trip
 * to Redis (`addBulk`). All or nothing: it throws when Redis doesn't take them, and the caller decides
 * what happens then (the outbox, a log line). Job ids still dedupe one by one. Callers split into
 * ENQUEUE_BATCH_SIZE jobs themselves; a longer list is refused rather than sent as one.
 */
export async function enqueueEmailBatches(items: EmailBatchItem[]) {
  if (items.length === 0) return []
  if (items.length > ENQUEUE_BATCH_SIZE) {
    throw new Error(`enqueueEmailBatches: ${items.length} jobs in one add, at most ${ENQUEUE_BATCH_SIZE}`)
  }
  const correlationId = getCorrelationId()
  const trace = currentJobTrace()
  return withTimeout(
    getEmailQueue().addBulk(
      items.map(({ data, options }) => ({
        name: JOB_NAMES.SEND_EMAIL_BATCH,
        data: {
          jobType: JOB_NAMES.SEND_EMAIL_BATCH,
          payload: data,
          v: options?.jobVersion ?? JOB_VERSION,
          correlationId: options?.correlationId ?? correlationId,
          ...((options?.trace ?? trace) ? { trace: options?.trace ?? trace } : {}),
        },
        opts: {
          ...(options?.jobId ? { jobId: options.jobId } : {}),
          ...(options?.priority ? { priority: options.priority } : {}),
        },
      })),
    ),
    ENQUEUE_TIMEOUT_MS,
  )
}

/** The job id of a broadcast batch — the same recipients under the same prefix make the same id, so
 * a rerun that slices identically is swallowed by the queue (and one that doesn't, by the markers). */
export const emailBatchJobId = (prefix: string, keys: string[]) =>
  `${prefix}-emails-${createHash('sha256').update(keys.join(',')).digest('hex').slice(0, 20)}`

/**
 * One broadcast's recipients sliced into batch jobs of EMAIL_BATCH_MAX. With a prefix, each person's
 * key is `<prefix>-email-<recipientId>` (as their single job id was) and each batch gets a stable id.
 * A recipient's own subject, body or headers (EmailBatchRecipient) ride along with them.
 */
export const planEmailBatches = (
  recipients: ({ id: string } & Omit<EmailBatchRecipient, 'key'>)[],
  content: Omit<EmailBatchJobData, 'recipients'>,
  jobIdPrefix?: string,
): { data: EmailBatchJobData; jobId?: string }[] =>
  chunked(recipients, EMAIL_BATCH_MAX).map((slice) => {
    const batch = slice.map(({ id, ...own }) => ({ ...own, ...(jobIdPrefix ? { key: `${jobIdPrefix}-email-${id}` } : {}) }))
    return {
      data: { ...content, recipients: batch },
      ...(jobIdPrefix
        ? {
            jobId: emailBatchJobId(
              jobIdPrefix,
              batch.map((r) => r.key!),
            ),
          }
        : {}),
    }
  })

/** `list` in consecutive slices of at most `size`. */
export const chunked = <T>(list: T[], size = ENQUEUE_BATCH_SIZE): T[][] => {
  const chunks: T[][] = []
  for (let i = 0; i < list.length; i += size) chunks.push(list.slice(i, i + size))
  return chunks
}

export async function enqueueSms(data: SmsJobData, options?: EnqueueOptions) {
  return enqueueJob({ jobType: JOB_NAMES.SEND_SMS, payload: data }, options, getSmsQueue())
}

export async function enqueueFeedbackRequest(data: FeedbackRequestJobData, options?: EnqueueOptions) {
  return enqueueJob({ jobType: JOB_NAMES.FEEDBACK_REQUEST, payload: data }, options)
}

export async function enqueueGenerateExport(data: GenerateExportJobData, options?: EnqueueOptions) {
  return enqueueJob({ jobType: JOB_NAMES.GENERATE_EXPORT, payload: data }, options, getHeavyQueue())
}

export async function enqueueResidentMessage(data: ResidentMessageJobData, options?: EnqueueOptions) {
  return enqueueJob({ jobType: JOB_NAMES.RESIDENT_MESSAGE, payload: data }, options)
}

export async function enqueueExportReady(data: ExportReadyJobData, options?: EnqueueOptions) {
  return enqueueJob({ jobType: JOB_NAMES.EXPORT_READY, payload: data }, options)
}

/** Edits within this window after the first one ride along in its job instead of adding their own. */
export const EVENT_UPDATED_DEBOUNCE_MS = 60_000
/** Past the debounce window, so the last edit it swallowed has long committed when the job reads. */
const EVENT_UPDATED_DELAY_MS = EVENT_UPDATED_DEBOUNCE_MS + 5_000

/**
 * Debounced per event: while the first edit's job is inside its window, later adds are dropped —
 * data included — so the job keeps the pre-burst baseline and notifies once about all of it.
 */
export async function enqueueEventUpdated(data: EventUpdatedJobData, options?: EnqueueOptions) {
  return enqueueJob(
    { jobType: JOB_NAMES.EVENT_UPDATED, payload: data },
    {
      delay: EVENT_UPDATED_DELAY_MS,
      deduplication: { id: `event-updated-${data.eventId}`, ttl: EVENT_UPDATED_DEBOUNCE_MS },
      ...options,
    },
  )
}

export async function enqueueEventCancelled(data: EventCancelledJobData, options?: EnqueueOptions) {
  return enqueueJob({ jobType: JOB_NAMES.EVENT_CANCELLED, payload: data }, options)
}

export async function enqueuePasswordReset(data: PasswordResetJobData, options?: EnqueueOptions) {
  return enqueueJob({ jobType: JOB_NAMES.PASSWORD_RESET, payload: data }, options)
}

export async function enqueueAttendanceReminder(data: AttendanceReminderJobData, options?: EnqueueOptions) {
  return enqueueJob({ jobType: JOB_NAMES.ATTENDANCE_REMINDER, payload: data }, options)
}

/** "Zkontrolovat teď" in the superadmin's Compliance — the nightly check at once. One a minute at
 * most: a second press while it runs rides along. */
export async function enqueueComplianceCheck(options?: EnqueueOptions) {
  return enqueueJob(
    { jobType: JOB_NAMES.COMPLIANCE_CHECK, payload: {} },
    { deduplication: { id: 'compliance-check-manual', ttl: 60_000 }, ...options },
  )
}

export async function enqueueRegistrationDigest(data: RegistrationDigestJobData, options?: EnqueueOptions) {
  return enqueueJob({ jobType: JOB_NAMES.REGISTRATION_DIGEST, payload: data }, options)
}

/** "Novinky a tipy na akce" now, not on Thursday (scripts/event-tips.ts --send). Still one per person
 * per 14 days and per week (lib/notifications/event-tips). */
export async function enqueueEventTipsDigest(options?: EnqueueOptions) {
  return enqueueJob(
    { jobType: JOB_NAMES.EVENT_TIPS_DIGEST, payload: {} },
    { jobId: `event-tips-manual-${Date.now()}`, ...options },
    getHeavyQueue(),
  )
}

export async function enqueueImportEvents(data: ImportEventsJobData, options?: EnqueueOptions) {
  return enqueueJob({ jobType: JOB_NAMES.IMPORT_EVENTS, payload: data }, options, getHeavyQueue())
}
