import type { LegalAttachment } from '@/lib/legal'
import type { ImportInput } from '@/lib/import/contracts'

export const QUEUE_NAME = 'lonvita' as const
/** E-mails and SMS each go through a queue of their own: rate-limited to what the provider takes, and
 * never stuck behind an import or an export rendering in the main queue. */
export const EMAIL_QUEUE_NAME = 'lonvita-email' as const
export const SMS_QUEUE_NAME = 'lonvita-sms' as const
/** Imports (AI extraction, minutes per source) and export rendering — slow and bursty (a nightly
 * scan queues a job per source), so they get their own queue and slots. Otherwise a batch of them
 * holds every slot of the main queue while a password reset or a cancellation fan-out waits. */
export const HEAVY_QUEUE_NAME = 'lonvita-heavy' as const

export const JOB_NAMES = {
  SEND_EMAIL: 'send-email',
  SEND_EMAIL_BATCH: 'send-email-batch',
  SEND_SMS: 'send-sms',
  CLEANUP_NOTIFICATIONS: 'cleanup-notifications',
  FEEDBACK_REQUEST: 'feedback-request',
  RESIDENT_MESSAGE: 'resident-message',
  GENERATE_EXPORT: 'generate-export',
  EXPORT_READY: 'export-ready',
  CLEANUP_EXPORTS: 'cleanup-exports',
  EVENT_UPDATED: 'event-updated',
  EVENT_CANCELLED: 'event-cancelled',
  PASSWORD_RESET: 'password-reset',
  SYNC_STATUSES: 'sync-statuses',
  ATTENDANCE_REMINDER: 'attendance-reminder',
  DATA_RETENTION: 'data-retention',
  IMPORT_EVENTS: 'import-events',
  EXPORT_AUDIT_TRAIL: 'export-audit-trail',
  REMINDER_SMS: 'reminder-sms',
  SNAPSHOT_ACTIVE_USERS: 'snapshot-active-users',
  COMPLIANCE_CHECK: 'compliance-check',
  OUTBOX_RELAY: 'outbox-relay',
  RESTORE_REMINDERS: 'restore-reminders',
  REGISTRATION_DIGEST: 'registration-digest',
  BILLING_STATUS: 'billing-status',
  EVENT_TIPS_DIGEST: 'event-tips-digest',
  OPS_METRICS: 'ops-metrics',
} as const

export type JobName = (typeof JOB_NAMES)[keyof typeof JOB_NAMES]

/** What an e-mail about an obec's event is counted as (lib/usage/email-usage) — the obec's overview of
 * who mails how much. Without it an e-mail isn't counted (the platform's and the account's own mail). */
export type EmailUsageTag = {
  municipalityId: number
  organizationId?: number | null
  eventId?: number | null
  kind: 'cancellation' | 'change' | 'message' | 'reminder' | 'feedback'
}

export type EmailJobData = {
  to: string | string[]
  subject: string
  body: string
  replyTo?: string
  from?: string
  /** Extra MIME headers — e.g. List-Unsubscribe on a newsletter (lib/email/unsubscribe). */
  headers?: Record<string, string>
  usage?: EmailUsageTag
  /** Legal documents attached in full (lib/legal-html). The text is built in the worker, so the job
   * stays small. A worker from before this field sends the e-mail without them — its link remains. */
  legalDocuments?: LegalAttachment[]
}

export type EmailJobResult = {
  messageId: string
  accepted: string[]
}

/** Most recipients Resend takes in one batch request. */
export const EMAIL_BATCH_MAX = 100

/**
 * One e-mail to many — the same subject and body for each recipient, sent as one request to Resend's
 * batch endpoint (up to EMAIL_BATCH_MAX). For broadcasts only: at the provider's 2 requests a second,
 * a circle of 10 000 is about a minute instead of over an hour. Each recipient gets their own message
 * (nobody sees the others' addresses). `key` names that person's copy across reruns of the same
 * broadcast (lib/queue/email-sent-marker); without one, only the job id protects against a resend.
 */
export type EmailBatchJobData = {
  subject: string
  body: string
  replyTo?: string
  from?: string
  recipients: EmailBatchRecipient[]
  usage?: EmailUsageTag
}

/**
 * One person of a batch. `subject`, `body` and `headers` are theirs alone when given — a digest whose
 * content differs per person (the event tips) still goes out as one request for a hundred of them.
 */
export type EmailBatchRecipient = {
  to: string
  key?: string
  subject?: string
  body?: string
  headers?: Record<string, string>
}

export type EmailBatchJobResult = { sent: number; skipped: number; rejected: number }

/**
 * Brief §8 "Webová aplikace, tudíž oznámení o změně/zrušení musí jít přes SMS/mail" — sent via
 * BulkGate (worker sms.processor). `requestId` makes the queue job id, so the same announcement
 * isn't enqueued twice for one person. Sent only on a cancel, to the approved registrants (at most one
 * per place) of an event of fewer than SMS_LARGE_EVENT_CAPACITY places (collections/shared/notify).
 */
export type SmsJobData = {
  to: string
  message: string
  requestId?: string
  /** The obec whose SMS it is — counted against its yearly SMS quota (SmsMessages). Optional: jobs
   * queued before it existed carry none. */
  municipalityId?: number
  /** The organization whose event it is about — kept on the ledger row (SmsMessages.organization).
   * Optional: jobs queued before it existed carry none. */
  organizationId?: number
  /** Only on jobs queued before 12. 11. 2026 (past the quota when queued; held no reservation). The
   * ledger decides what's overage now (lib/billing/sms-ledger). */
  overage?: boolean
}

/**
 * Notifications pile up forever otherwise — nothing in the app ever deletes one (Notifications'
 * own access.delete is closed). Enqueued only by the worker's own scheduler, on a daily cron.
 */
/**
 * The day-before reminder by SMS, for a participant who chose SMS (Profiles.notifySms) — delayed to
 * fire 24 h before the event, with a fixed job id per registration (collections/shared/reminders).
 * Everything is checked again when it fires: still approved, the event still on and small enough.
 */
/** The day-before SMS reminder, discontinued 12. 11. 2026 (SMS go out only on a cancellation). Only
 * jobs delayed before then still arrive — the worker drops them unsent. */
export type ReminderSmsJobData = { registrationId: number | string }
export type ReminderSmsJobResult = { sent: number; skipped?: string }

/** The nightly check of the register of law (LegalRequirements): reviews that came due, and new or
 * upcoming versions of the watched regulations in e-Sbírka (lib/compliance/esbirka). */
export type ComplianceCheckJobData = Record<string, never>
export type ComplianceCheckJobResult = {
  checked: number
  changed: string[]
  dueForReview: string[]
  failed: string[]
}

/** The daily step of unpaid and ended obce (lib/billing/status): warnings, read-only, termination, erasure. */
export type BillingStatusJobData = Record<string, never>
export type BillingStatusJobResult = {
  warned: number
  madeReadOnly: number
  terminated: number
  erased: number
  /** Terminated obce past their period that the platform hasn't confirmed for erasure. */
  awaitingConfirmation: number
  eventsCancelled: number
  clockStarted: number
  /** Licence reminders sent (expiring soon / expired). */
  licenceReminded: number
  /** Active obce suspended because their licence ran out and wasn't renewed. */
  licenceSuspended: number
  /** Trial reminders sent (lib/billing/status-step checkTrials). */
  trialReminded: number
  /** Licence bands fixed for a new licence year, the next year's decided in the autumn, and of those
   * raised by the growth band (lib/billing/licence-tier). */
  tiersFixed?: number
  tiersEvaluated?: number
  tiersRaised?: number
  failed: number
}

/** The monthly snapshot of every obec's users (lib/billing/active-users) — on the worker's cron. */
export type SnapshotActiveUsersJobData = Record<string, never>
export type SnapshotActiveUsersJobResult = { snapshots: number; failed: number }

export type CleanupNotificationsJobData = Record<string, never>

export type CleanupNotificationsJobResult = {
  deleted: number
}

/**
 * US-U-03 — "ohodnoťte akci" prompt for one participant the organizer marked as attended, delayed
 * until a while after the event ends. Carries only the id: the worker re-reads everything when it
 * fires, since attendance, the event's time or its cancellation may all have changed meanwhile.
 */
export type FeedbackRequestJobData = {
  registrationId: number | string
}

export type FeedbackRequestJobResult = {
  sent: boolean
  /** Why nothing was sent — for the job's log line. */
  skipped?: string
}

/**
 * Renders one row of the `exports` collection (a DOCX/PDF report or a CSV) and uploads it to S3.
 * Carries only the id: what to render, for whom and with which parameters lives on the row, which
 * the POST /api/exports route validated and access-checked before enqueueing.
 */
export type GenerateExportJobData = {
  exportId: number | string
}

export type GenerateExportJobResult = {
  generated: boolean
  skipped?: string
  bytes?: number
}

/**
 * Fired a little after an export finishes: if its owner still hasn't downloaded it (they closed
 * the dialog before it was ready), they get an in-app notification — and an e-mail, if they want
 * those — with the download link. Whoever downloaded it straight away hears nothing.
 */
/** The obec's message to all its residents (lib/residents/message). */
export type ResidentMessageJobData = { messageId: number | string }
export type ResidentMessageJobResult = { recipients: number; skipped?: string }

export type ExportReadyJobData = {
  exportId: number | string
}

export type ExportReadyJobResult = {
  notified: boolean
  skipped?: string
}

/** Nightly: drops exports past their `expiresAt`, the S3 file together with the row. */
export type CleanupExportsJobData = Record<string, never>

export type CleanupExportsJobResult = {
  deleted: number
}

/**
 * Tells an event's registrants it was edited — in-app and by e-mail. Enqueued from Events'
 * afterChange hook, i.e. before the edit commits, so it's delayed and carries only what the
 * notifiable fields looked like *before* the edit: the worker re-reads the event and diffs.
 * Debounced per event (see enqueueEventUpdated), so a burst of saves makes one notification
 * against the first save's baseline.
 */
export type EventUpdatedJobData = {
  eventId: number | string
  /** `comparable()` form of every notifiable field before the first edit of the burst. */
  before: Record<string, string>
}

export type EventUpdatedJobResult = {
  notified: number
  skipped?: string
}

/**
 * Tells an event's registrants it's off and drops their queued reminders. A snapshot rather than
 * an id: after a consented hard delete the event and its registrations no longer exist.
 */
export type EventCancelledJobData = {
  eventId: number | string
  title: string
  /** When it was to start — said in the SMS and e-mail. Optional: jobs queued before it existed
   * carry none (then the event row, if still there, says). */
  startsAt?: string
  /** Whose SMS service texts the registrants. Optional: jobs queued before it existed carry none. */
  municipalityId?: number
  /** The event's capacity — SMS go out only below SMS_LARGE_EVENT_CAPACITY places (lib/capacity). Optional:
   * jobs queued before it existed carry none (then the event row, if still there, says). */
  capacity?: number
  /** The pořadatel — told when the obec's SMS quota left some registrants without one. Optional:
   * jobs queued before it existed carry none (then the event row, if still there, says). */
  organizerId?: number | string
  /** The organization running the event (the obec's, or an organizer's) — what its SMS are counted
   * against on the obec's ledger, so the obec sees who used its SMS package. Optional: jobs queued
   * before it existed carry none (then the event row, if still there, says). */
  organizationId?: number
  /** Pending/approved registrants to tell (the organizer excluded) — approved first, then by when
   * they signed up: the order SMS go out in when the quota runs short. */
  userIds: (number | string)[]
  /** Who gets the SMS: approved registrants only (the organizer excluded). Optional: jobs queued before
   * it existed carry none — then the first `capacity` of `userIds` (approved come first). */
  smsUserIds?: (number | string)[]
  /** Every registration of the event, whose reminder jobs have to go. */
  registrationIds: (number | string)[]
  /** Volunteers whose invitation or offer for the event was still waiting — they hear it's off too.
   * Optional: jobs queued before it existed carry none. */
  volunteerUserIds?: (number | string)[]
}

export type EventCancelledJobResult = {
  notified: number
  skipped?: string
}

/**
 * "Zapomenuté heslo" — the whole of it: finding the account, minting the token and sending the
 * link. The request only validates, rate-limits and enqueues this, the same for an address with
 * an account as for one without, so neither its response nor its timing says which it was. The
 * token never enters the queue: the worker mints it and hands the e-mail straight to Resend.
 */
export type PasswordResetJobData = {
  /** Already validated and lower-cased by forgotPasswordInputSchema. */
  email: string
  /** Base URL the reset link points at (the app the request came through). */
  appUrl: string
}

export type PasswordResetJobResult = {
  sent: boolean
  skipped?: string
  messageId?: string
}

/**
 * Every quarter of an hour: writes down the statuses that change with the clock alone — events
 * past their end become 'finished', deletion requests past their 24 h 'expired', volunteer
 * invitations still waiting when their event starts 'withdrawn'. Reads already derive the first
 * two (the collections' afterRead hooks); this makes the stored value, which filters, counts and
 * the admin see, catch up. Enqueued only by the worker's own scheduler.
 */
export type SyncStatusesJobData = Record<string, never>

export type SyncStatusesJobResult = {
  eventsFinished: number
  deletionRequestsExpired: number
  coOrganizingInvitationsExpired: number
  /** Pending volunteer invitations/offers whose event has started — nobody can accept them now. */
  volunteerInvitationsWithdrawn: number
  /** Cancelled events whose announcement never reached the queue, queued again. */
  cancellationNoticesCaughtUp: number
}

/**
 * Nightly: removes what no overview reads any more, by the periods in lib/retention/policy.ts —
 * decided requests and invitations, cancelled events, stale registrations, orphaned uploads, audit
 * entries past their retention. Every removal is written to the audit log in the same transaction.
 * `DATA_RETENTION_MODE=enforce` deletes; otherwise the run only counts. Enqueued only by the
 * worker's own scheduler.
 */
export type DataRetentionJobData = Record<string, never>

export type DataRetentionStepResult = {
  /** Rows the rule matched (all of them in a dry run; up to the per-run cap). */
  matched: number
  deleted: number
}

export type DataRetentionJobResult = {
  mode: 'enforce' | 'dry-run'
  steps: Record<string, DataRetentionStepResult>
  /** Steps that threw — the others ran regardless. */
  failed: string[]
  /** How long the whole run took — the monthly capacity overview (scripts/capacity.sql) watches it:
   * a run of minutes is the trigger for partitioning the logs. */
  durationMs: number
}

/**
 * Brief §4/§7 "Po skončení akce organizátorovi přijde upozornění, že má vyplnit docházku." —
 * delayed until a few hours after the event ends. Carries only the id: the worker re-reads the
 * event and its registrations when it fires, and skips the nudge if there's nothing left to fill
 * in (event cancelled or deleted, nobody approved, attendance already marked).
 */
export type AttendanceReminderJobData = {
  eventId: number | string
}

export type AttendanceReminderJobResult = {
  sent: boolean
  skipped?: string
  messageId?: string
}

/**
 * Reads events out of one input — a saved source, a pasted program, an uploaded file — into
 * EventImportCandidates for the obec's admin to approve (lib/import/pipeline). Carries only what
 * to read; the file itself waits in S3 (lib/import/storage).
 */
export type ImportEventsJobData = ImportInput

export type ImportEventsJobResult = {
  found: number
  created: number
  updated: number
  skipped?: string
}

/**
 * Nightly: each finished day of the audit log and the security events goes, as one JSON Lines file,
 * to the write-once audit bucket (AUDIT_EXPORT_BUCKET, S3 Object Lock) — the copy outside the app
 * that vyhláška č. 409/2025 Sb. § 22 odst. 5 asks for. Days already there are skipped, so a missed
 * night is caught up. Enqueued only by the worker's own scheduler.
 */
export type ExportAuditTrailJobData = Record<string, never>

export type ExportAuditTrailJobResult = {
  /** Days written this run (YYYY-MM-DD, UTC). */
  exported: string[]
  /** Days that failed — tried again the next night. */
  failed: string[]
  /** not_configured: no bucket. lock_not_enforced: the bucket let the run delete (or didn't lock) its
   * probe file; probe_failed: the bucket couldn't be checked (S3 down) — nothing exported either way,
   * so data retention keeps the rows too. */
  skipped?: 'not_configured' | 'lock_not_enforced' | 'probe_failed'
}

/**
 * Every minute: hands the outbox's jobs (lib/outbox) that still aren't in the queue a minute after
 * they were written to it again, under their own job ids; drops what was dispatched a week ago; and
 * says (log, Sentry) when announcements are stuck or e-mails pile up. Enqueued only by the worker's
 * own scheduler.
 */
export type OutboxRelayJobData = Record<string, never>

/**
 * Every minute: one `ops.metrics` log line with the numbers a dashboard charts (worker
 * processors/ops-metrics) — sign-ups, the outbox, the queues, the cache. Enqueued only by the
 * worker's own scheduler; the line reaches the dashboard through the log drain.
 */
export type OpsMetricsJobData = Record<string, never>

export type QueueMetrics = {
  waiting: number
  active: number
  delayed: number
  failed: number
  /** Seconds the oldest waiting job has been in the queue; null when none waits. */
  oldestWaitingSeconds: number | null
}

export type OpsMetricsJobResult = {
  registrationsLast5Min: number | null
  /** Seconds since the oldest row not yet handed to the queue was written; null when there is none. */
  outboxOldestSeconds: number | null
  queues: Record<string, QueueMetrics> | null
  cache: { hits: number; misses: number; hitRatio: number | null } | null
}

export type OutboxRelayJobResult = {
  relayed: number
  failed: number
  /** Rows dispatched long ago (or given up on) deleted this run. */
  purged: number
  /** Not in the queue OUTBOX_STUCK_AFTER_MS after they were written — the alert. */
  stuck: number
  emailsWaiting: number | null
}

/**
 * Every hour: puts back the reminders of the coming days that Redis lost (collections/shared/reminders
 * restoreMissingReminders) — only those still ahead. Enqueued only by the worker's own scheduler.
 */
export type RestoreRemindersJobData = Record<string, never>
export type RestoreRemindersJobResult = { events: number; restored: number; failed: number }

/**
 * The e-mail to an event's team about the registrations of one window (lib/notifications/
 * registration-digest) — one per recipient instead of one per registration. Queued by the
 * registrations' hook, delayed until the window has closed.
 */
export type RegistrationDigestJobData = { eventId: number | string; windowStart: number }
export type RegistrationDigestJobResult = { recipients: number; registrations: number; emails: number }

/**
 * "Novinky a tipy na akce" (lib/notifications/event-tips) — every Thursday morning; each person gets
 * one every 14 days (Profiles.lastTipsSentAt). Enqueued only by the worker's own scheduler.
 */
export type EventTipsDigestJobData = Record<string, never>
export type EventTipsDigestJobResult = {
  /** With an active marketing consent and a home obec, due for one. */
  candidates: number
  emails: number
  /** Due, but nothing coming in their obec — no e-mail rather than an empty one. */
  nothingToSend: number
  /** Due, but their obec is read-only or terminated (lib/billing/status) — no newsletter. */
  obecInactive: number
}

/**
 * The version of the job contract the enqueuing code speaks. The app (Vercel) and the worker (Railway)
 * deploy minutes apart, in either order, so for a while one runs code the other doesn't have yet:
 *
 * - A newer app → older worker: a job type or payload the old worker can't handle. Bump JOB_VERSION
 *   with any such change (a new job type, a new required field, a field read differently); the old
 *   worker sees a version above its own and puts the job back for a minute until the new worker runs,
 *   instead of failing it (worker runtime/job-version).
 * - A newer worker → older app's jobs: always handled. A processor treats a field it added as optional
 *   for as long as jobs without it can still be in the queue (delayed reminders: weeks).
 *
 * Only ever goes up.
 */
export const JOB_VERSION = 2

/**
 * Carried on every job so a failure in the worker can be traced back to the web request that
 * produced it — the same id the proxy put on the original request. Without it the two halves
 * of a send ("user asked for a password reset" on Vercel, "Resend rejected it" on Railway) are
 * two unrelated log lines minutes apart.
 */
type Traced = {
  correlationId?: string
  /** JOB_VERSION of the code that enqueued it — a worker older than that defers the job (worker
   * runtime/job-version). Missing on jobs from before versioning: read as 0. */
  v?: number
  /** The Sentry trace to continue (lib/queue/trace). */
  trace?: import('./trace').JobTrace
}

export type QueueJobEnvelope =
  | ({ jobType: typeof JOB_NAMES.SEND_EMAIL; payload: EmailJobData } & Traced)
  | ({ jobType: typeof JOB_NAMES.SEND_EMAIL_BATCH; payload: EmailBatchJobData } & Traced)
  | ({ jobType: typeof JOB_NAMES.SEND_SMS; payload: SmsJobData } & Traced)
  | ({
      jobType: typeof JOB_NAMES.CLEANUP_NOTIFICATIONS
      payload: CleanupNotificationsJobData
    } & Traced)
  | ({ jobType: typeof JOB_NAMES.FEEDBACK_REQUEST; payload: FeedbackRequestJobData } & Traced)
  | ({ jobType: typeof JOB_NAMES.GENERATE_EXPORT; payload: GenerateExportJobData } & Traced)
  | ({ jobType: typeof JOB_NAMES.RESIDENT_MESSAGE; payload: ResidentMessageJobData } & Traced)
  | ({ jobType: typeof JOB_NAMES.EXPORT_READY; payload: ExportReadyJobData } & Traced)
  | ({ jobType: typeof JOB_NAMES.CLEANUP_EXPORTS; payload: CleanupExportsJobData } & Traced)
  | ({ jobType: typeof JOB_NAMES.EVENT_UPDATED; payload: EventUpdatedJobData } & Traced)
  | ({ jobType: typeof JOB_NAMES.EVENT_CANCELLED; payload: EventCancelledJobData } & Traced)
  | ({ jobType: typeof JOB_NAMES.PASSWORD_RESET; payload: PasswordResetJobData } & Traced)
  | ({ jobType: typeof JOB_NAMES.SYNC_STATUSES; payload: SyncStatusesJobData } & Traced)
  | ({ jobType: typeof JOB_NAMES.ATTENDANCE_REMINDER; payload: AttendanceReminderJobData } & Traced)
  | ({ jobType: typeof JOB_NAMES.DATA_RETENTION; payload: DataRetentionJobData } & Traced)
  | ({ jobType: typeof JOB_NAMES.IMPORT_EVENTS; payload: ImportEventsJobData } & Traced)
  | ({ jobType: typeof JOB_NAMES.EXPORT_AUDIT_TRAIL; payload: ExportAuditTrailJobData } & Traced)
  | ({ jobType: typeof JOB_NAMES.REMINDER_SMS; payload: ReminderSmsJobData } & Traced)
  | ({ jobType: typeof JOB_NAMES.SNAPSHOT_ACTIVE_USERS; payload: SnapshotActiveUsersJobData } & Traced)
  | ({ jobType: typeof JOB_NAMES.BILLING_STATUS; payload: BillingStatusJobData } & Traced)
  | ({ jobType: typeof JOB_NAMES.COMPLIANCE_CHECK; payload: ComplianceCheckJobData } & Traced)
  | ({ jobType: typeof JOB_NAMES.OUTBOX_RELAY; payload: OutboxRelayJobData } & Traced)
  | ({ jobType: typeof JOB_NAMES.OPS_METRICS; payload: OpsMetricsJobData } & Traced)
  | ({ jobType: typeof JOB_NAMES.RESTORE_REMINDERS; payload: RestoreRemindersJobData } & Traced)
  | ({ jobType: typeof JOB_NAMES.REGISTRATION_DIGEST; payload: RegistrationDigestJobData } & Traced)
  | ({ jobType: typeof JOB_NAMES.EVENT_TIPS_DIGEST; payload: EventTipsDigestJobData } & Traced)
