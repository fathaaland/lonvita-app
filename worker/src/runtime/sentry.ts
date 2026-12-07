import * as Sentry from '@sentry/node'

import { setQueueTraceSource } from '@/lib/queue/trace'
import { scrubBreadcrumb, scrubSentryEvent, scrubSpan } from '@/lib/scrub-pii'

/**
 * Sentry for the worker — what fails here (an e-mail that used up its tries, a crashed process, a
 * scheduled job that stopped running) never reaches the app's Sentry otherwise. The same project as
 * the app: SENTRY_DSN, or NEXT_PUBLIC_SENTRY_DSN when the service shares the app's variables. Without
 * either it stays off (local runs, tests).
 *
 * No `sendDefaultPii`, no local variables, no job data on the events: jobs carry e-mail addresses,
 * phone numbers and message texts — only ids, types and the error leave for Sentry.
 */
const dsn = process.env.SENTRY_DSN?.trim() || process.env.NEXT_PUBLIC_SENTRY_DSN?.trim() || undefined

export const sentryEnabled = Boolean(dsn)

Sentry.init({
  dsn,
  // The image sets NODE_ENV=production, so a worker run anywhere but Railway (a local container
  // started without docker-compose's SENTRY_ENVIRONMENT) is "local", never "production".
  environment:
    process.env.SENTRY_ENVIRONMENT ??
    process.env.RAILWAY_ENVIRONMENT_NAME ??
    (process.env.NODE_ENV === 'production' ? 'local' : process.env.NODE_ENV),
  release: process.env.RAILWAY_GIT_COMMIT_SHA || undefined,
  serverName: 'lonvita-worker',
  initialScope: { tags: { service: 'worker' } },
  // A job is traced exactly when the request that enqueued it was (its sentry-trace header, continued
  // in runtime/spawn-worker): one trace from the click to the e-mail, at the app's sample rate and at
  // no extra cost. Jobs nobody clicked for (schedules, the outbox relay) are not traced.
  tracesSampler: ({ inheritOrSampleWith }) => inheritOrSampleWith(0),
  // A failed query's values, addresses and phone numbers in an error message stay here (lib/scrub-pii).
  beforeSend: scrubSentryEvent,
  beforeSendSpan: scrubSpan,
  beforeBreadcrumb: scrubBreadcrumb,
})

// Jobs this process enqueues (a follow-up of a job) carry the current trace on.
setQueueTraceSource(() => Sentry.getTraceData())

/** What is still on its way to Sentry — before the process exits (runtime/shutdown). */
export const flushSentry = async (timeoutMs = 2_000): Promise<void> => {
  if (!sentryEnabled) return
  await Sentry.flush(timeoutMs).catch(() => undefined)
}

export { Sentry }
