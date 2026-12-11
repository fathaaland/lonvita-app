import { z } from 'zod'

import {
  EMAIL_QUEUE_NAME,
  HEAVY_QUEUE_NAME,
  JOB_NAMES,
  SMS_QUEUE_NAME,
  type AttendanceReminderJobData,
  type EmailBatchJobData,
  type EmailJobData,
  type EventCancelledJobData,
  type EventUpdatedJobData,
  type ExportReadyJobData,
  type FeedbackRequestJobData,
  type GenerateExportJobData,
  type ImportEventsJobData,
  type JobName,
  type PasswordResetJobData,
  type RegistrationDigestJobData,
  type ReminderSmsJobData,
  type ScanEventSourcesJobData,
  type SmsJobData,
} from './contracts'

/**
 * What a worker checks a job's payload against before running it (worker runtime/spawn-worker). The
 * TypeScript types in ./contracts hold for code that enqueues; a job in Redis is whatever was written
 * there — by an older deploy, a hand-made replay, an outbox row (lib/outbox) or a bug. A payload that
 * doesn't fit fails for good (UnrecoverableError) with the field that's wrong, instead of failing ten
 * times deep inside a processor — or, worse, half-way through a fan-out.
 *
 * Only what processors rely on is required; unknown fields pass (a newer field on an older worker).
 * The payload handed to the processor is the job's own, unchanged — this is a gate, not a transform.
 * Each schema is tied to its type (`z.ZodType<T>`), so the two can't drift apart unnoticed.
 */

const id = z.union([z.number(), z.string().min(1)])
const headers = z.record(z.string())
const none = z.object({})

type Schema<T> = z.ZodType<T, z.ZodTypeDef, unknown>

const emailUsage = z.object({
  municipalityId: z.number().int().positive(),
  organizationId: z.number().int().positive().nullish(),
  eventId: z.number().int().positive().nullish(),
  kind: z.enum(['cancellation', 'change', 'message', 'reminder', 'feedback']),
})

const email: Schema<EmailJobData> = z.object({
  to: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]),
  subject: z.string(),
  body: z.string(),
  replyTo: z.string().optional(),
  from: z.string().optional(),
  headers: headers.optional(),
  usage: emailUsage.optional(),
})

const emailBatch: Schema<EmailBatchJobData> = z.object({
  subject: z.string(),
  body: z.string(),
  replyTo: z.string().optional(),
  from: z.string().optional(),
  recipients: z.array(
    z.object({
      to: z.string().min(1),
      key: z.string().optional(),
      subject: z.string().optional(),
      body: z.string().optional(),
      headers: headers.optional(),
    }),
  ),
  usage: emailUsage.optional(),
})

const sms: Schema<SmsJobData> = z.object({
  to: z.string().min(1),
  message: z.string().min(1),
  requestId: z.string().optional(),
  municipalityId: z.number().optional(),
  organizationId: z.number().optional(),
  overage: z.boolean().optional(),
})

const eventUpdated: Schema<EventUpdatedJobData> = z.object({ eventId: id, before: z.record(z.string()) })

const eventCancelled: Schema<EventCancelledJobData> = z.object({
  eventId: id,
  title: z.string(),
  startsAt: z.string().optional(),
  municipalityId: z.number().optional(),
  capacity: z.number().optional(),
  organizerId: id.optional(),
  organizationId: z.number().optional(),
  userIds: z.array(id),
  smsUserIds: z.array(id).optional(),
  registrationIds: z.array(id),
  volunteerUserIds: z.array(id).optional(),
})

const passwordReset: Schema<PasswordResetJobData> = z.object({ email: z.string().min(1), appUrl: z.string().min(1) })

const importEvents: Schema<ImportEventsJobData> = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('source'),
    sourceId: id,
    trigger: z.enum(['daily', 'weekly', 'manual', 'new_source']).optional(),
    requestedBy: id.nullish(),
  }),
  z.object({
    kind: z.literal('text'),
    municipalityId: id,
    requestedBy: id,
    organizationId: z.number().nullish(),
    text: z.string(),
  }),
  z.object({
    kind: z.literal('file'),
    municipalityId: id,
    requestedBy: id,
    organizationId: z.number().nullish(),
    fileKey: z.string().min(1),
    fileName: z.string(),
    mimeType: z.string(),
  }),
])

export const JOB_PAYLOAD_SCHEMAS: Record<JobName, z.ZodTypeAny> = {
  [JOB_NAMES.SEND_EMAIL]: email,
  [JOB_NAMES.SEND_EMAIL_BATCH]: emailBatch,
  [JOB_NAMES.SEND_SMS]: sms,
  [JOB_NAMES.REMINDER_SMS]: z.object({ registrationId: id }) satisfies Schema<ReminderSmsJobData>,
  [JOB_NAMES.FEEDBACK_REQUEST]: z.object({ registrationId: id }) satisfies Schema<FeedbackRequestJobData>,
  [JOB_NAMES.GENERATE_EXPORT]: z.object({ exportId: id }) satisfies Schema<GenerateExportJobData>,
  [JOB_NAMES.EXPORT_READY]: z.object({ exportId: id }) satisfies Schema<ExportReadyJobData>,
  [JOB_NAMES.EVENT_UPDATED]: eventUpdated,
  [JOB_NAMES.EVENT_CANCELLED]: eventCancelled,
  [JOB_NAMES.PASSWORD_RESET]: passwordReset,
  [JOB_NAMES.ATTENDANCE_REMINDER]: z.object({ eventId: id }) satisfies Schema<AttendanceReminderJobData>,
  [JOB_NAMES.REGISTRATION_DIGEST]: z.object({ eventId: id, windowStart: z.number() }) satisfies Schema<RegistrationDigestJobData>,
  [JOB_NAMES.SCAN_EVENT_SOURCES]: z.object({
    trigger: z.enum(['daily', 'weekly']).optional(),
  }) satisfies Schema<ScanEventSourcesJobData>,
  [JOB_NAMES.IMPORT_EVENTS]: importEvents,
  // Scheduled sweeps — nothing in the payload is read.
  [JOB_NAMES.CLEANUP_NOTIFICATIONS]: none,
  [JOB_NAMES.CLEANUP_EXPORTS]: none,
  [JOB_NAMES.SYNC_STATUSES]: none,
  [JOB_NAMES.DATA_RETENTION]: none,
  [JOB_NAMES.EXPORT_AUDIT_TRAIL]: none,
  [JOB_NAMES.SNAPSHOT_ACTIVE_USERS]: none,
  [JOB_NAMES.COMPLIANCE_CHECK]: none,
  [JOB_NAMES.OUTBOX_RELAY]: none,
  [JOB_NAMES.RESTORE_REMINDERS]: none,
  [JOB_NAMES.BILLING_STATUS]: none,
  [JOB_NAMES.EVENT_TIPS_DIGEST]: none,
  [JOB_NAMES.OPS_METRICS]: none,
}

/** Why a job's envelope or payload is refused — the paths of what's wrong, never the values (they
 * carry addresses and texts). Null when it fits. */
export function payloadProblem(data: { jobType?: unknown; payload?: unknown }): string | null {
  const schema = typeof data.jobType === 'string' ? JOB_PAYLOAD_SCHEMAS[data.jobType as JobName] : undefined
  if (!schema) return `unknown job type ${JSON.stringify(String(data.jobType)).slice(0, 80)}`
  const result = schema.safeParse(data.payload)
  if (result.success) return null
  return result.error.issues
    .slice(0, 5)
    .map((issue) => `${issue.path.join('.') || '(payload)'}: ${issue.code}`)
    .join('; ')
}

/**
 * The job types each dedicated queue carries — anything else on it was put there by mistake and would
 * run under the wrong rate limit (an import in the e-mail queue's 2 a second) or the wrong slots. The
 * main queue has no list: it still holds delayed jobs from before the dedicated queues existed.
 */
export const QUEUE_JOB_TYPES: Partial<Record<string, readonly JobName[]>> = {
  [EMAIL_QUEUE_NAME]: [JOB_NAMES.SEND_EMAIL, JOB_NAMES.SEND_EMAIL_BATCH],
  [SMS_QUEUE_NAME]: [JOB_NAMES.SEND_SMS],
  [HEAVY_QUEUE_NAME]: [JOB_NAMES.GENERATE_EXPORT, JOB_NAMES.IMPORT_EVENTS, JOB_NAMES.EVENT_TIPS_DIGEST],
}

export const isAllowedOnQueue = (queueName: string, jobType: unknown): boolean => {
  const allowed = QUEUE_JOB_TYPES[queueName]
  return !allowed || allowed.includes(jobType as JobName)
}
