import { RELIABILITY_WINDOW_MONTHS } from '@/lib/reliability'

/**
 * How long Lonvita keeps what — the one place the nightly cleanups (worker/src/processors:
 * data-retention, cleanup-notifications) and their tests take the periods from.
 * Three rules hold for all of it:
 * - nothing an overview counts is removed: approved registrations of events that took place
 *   (attendance, Datavita, reliability), rejected ones (the "Zamítnuto" chart), ratings, roles;
 * - a decision is removed only once its audit-log entry is what remembers it, and every removal is
 *   itself written to the audit log, in the same transaction (`data-retention.purge`);
 * - the audit log has a floor nobody goes under — the database refuses it (migration
 *   20261011_200000_data_retention_audit_log, trigger `audit_log_guard`).
 */
export const RETENTION = {
  /** A read notification is history — a month is plenty to find it again (worker cleanup-notifications). */
  notificationReadDays: 30,
  /** Unread ones get longer, so nobody loses a notification they haven't even seen yet. Past this the
   * notification is about something months gone, and the event it points at may not exist. */
  notificationDays: 90,
  /** Audit log — at least 18 months (vyhláška č. 409/2025 Sb. § 22 odst. 5 písm. c, the stricter of
   * the two regimes of the cybersecurity act), kept for the 3-year general limitation period
   * (občanský zákoník § 629), then removed: a log with personal data in it can't be kept for ever
   * either (GDPR čl. 5 odst. 1 písm. e). */
  auditLogMonths: 36,
  /** The floor the database enforces on its own — keep in step with the trigger's interval. */
  auditLogMinimumMonths: 18,
  /** A password sign-up that was sent the e-mail code (Users.emailCodeSentAt) but never entered it
   * (Users.emailVerifiedAt) nor finished
   * onboarding, and has nothing on it — no role, registration, event or Google identity. A week is
   * plenty to find the e-mail ("Poslat nový kód" is there meanwhile); past it the account is most
   * likely a typo or somebody else's address, and holds a personal e-mail nobody confirmed. */
  unverifiedAccountDays: 7,
  /** An upload nothing points at yet may be a cover picked in a form that hasn't been saved. */
  orphanMediaGraceHours: 48,
  /** A cancelled event (with what hangs off it), and a registration that ended up cancelled or was
   * never decided — counted from the event, past the reliability window, which still counts
   * omluvy (`selfCancelled`) on them. */
  staleEventDataMonths: RELIABILITY_WINDOW_MONTHS + 1,
  /** A decided request or invitation, once its event has started — nothing can be answered or
   * escalated any more. Longer than the pool's 30-day cooldown after a "no". */
  decidedRequestDays: 90,
  /** A decided organizer-role request — the applicant sees its outcome on their profile meanwhile. */
  organizerRequestMonths: 12,
  /** An event import run (ImportRuns) — the history next to a source, and what support looks at
   * when one misbehaves. What its AI calls cost stays on the usage-events ledger. */
  importRunDays: 180,
  /** System logs (SystemLogs) — diagnostics; a problem older than a quarter is fixed or forgotten. */
  systemLogDays: 90,
  /** Security events (SecurityEvents) — sign-ins and rate limits. A year shows a pattern across
   * seasons; the nightly copy in the write-once audit bucket outlives the row (worker
   * export-audit-trail, RETENTION.auditExportMonths). */
  securityEventMonths: 12,
  /** The billing ledgers — what each AI call (UsageEvents) and each SMS (SmsMessages) cost the obec.
   * The licence year's quota and the yearly settlement read the current year only; the invoice itself
   * is the accounting record. Kept for the 3-year general limitation period (občanský zákoník § 629),
   * for a dispute over a past bill, then removed: an AI call row names the user who made it. */
  billingLedgerMonths: 36,
  /** How long the write-once audit bucket locks each night's copy of the audit log and security
   * events — the floor of vyhláška č. 409/2025 Sb. § 22 odst. 5 písm. c, kept outside the app. */
  auditExportMonths: 18,
} as const

/** `enforce` removes; anything else (the default) only counts what would go and logs it — every new
 * rule runs that way first, in production, before anybody switches it on. */
export type RetentionMode = 'enforce' | 'dry-run'

export const retentionMode = (): RetentionMode =>
  process.env.DATA_RETENTION_MODE?.trim().toLowerCase() === 'enforce' ? 'enforce' : 'dry-run'

/**
 * Rules that remove even while DATA_RETENTION_MODE is still a dry run — one rule can be switched on
 * after its own dry runs looked right, without switching on all the others with it (the system logs
 * first: diagnostics, nobody's data). A comma-separated list of step names of the nightly
 * data-retention job, e.g. `DATA_RETENTION_ENFORCE_STEPS=old-system-logs`.
 */
export const retentionEnforcedSteps = (): Set<string> =>
  new Set(
    (process.env.DATA_RETENTION_ENFORCE_STEPS ?? '')
      .split(',')
      .map((name) => name.trim())
      .filter(Boolean),
  )

export const monthsBefore = (now: Date, months: number): Date => {
  const date = new Date(now)
  date.setMonth(date.getMonth() - months)
  return date
}

export const daysBefore = (now: Date, days: number): Date =>
  new Date(now.getTime() - days * 24 * 60 * 60 * 1000)

export const hoursBefore = (now: Date, hours: number): Date =>
  new Date(now.getTime() - hours * 60 * 60 * 1000)
