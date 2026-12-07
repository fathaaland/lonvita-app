import { scrubBreadcrumb, scrubSentryEvent, scrubSpan } from './src/lib/scrub-pii'

/** Shared between the three Sentry runtimes (browser, Node, edge). The DSN is a public key — it is
 * inlined into the client bundle on purpose. Without it Sentry stays off (tests, forks). */
export const sentryDsn = process.env.NEXT_PUBLIC_SENTRY_DSN

/** Vercel's environment (production / preview / development) — but only when actually running on
 * Vercel. `vercel env pull` writes VERCEL_ENV=production into .env.production.local, so a local
 * `next start` used to report as production; VERCEL_REGION is set by Vercel's runtime only, and
 * NEXT_PUBLIC_VERCEL_ENV only by its build. Anything else is "local" (a production build on a laptop)
 * or NODE_ENV. */
export const resolveSentryEnvironment = (env: {
  NEXT_PUBLIC_VERCEL_ENV?: string
  VERCEL_ENV?: string
  VERCEL_REGION?: string
  NODE_ENV?: string
}): string | undefined =>
  env.NEXT_PUBLIC_VERCEL_ENV ??
  (env.VERCEL_REGION ? env.VERCEL_ENV : undefined) ??
  (env.NODE_ENV === 'production' ? 'local' : env.NODE_ENV)

// Each variable spelled out: Next inlines NEXT_PUBLIC_* into the browser bundle only when read by name.
export const sentryEnvironment = resolveSentryEnvironment({
  NEXT_PUBLIC_VERCEL_ENV: process.env.NEXT_PUBLIC_VERCEL_ENV,
  VERCEL_ENV: process.env.VERCEL_ENV,
  VERCEL_REGION: process.env.VERCEL_REGION,
  NODE_ENV: process.env.NODE_ENV,
})

export const sentryTracesSampleRate = process.env.NODE_ENV === 'development' ? 1.0 : 0.1

/** Every runtime's events and breadcrumbs pass through lib/scrub-pii on the way out: a failed query's
 * values, e-mail addresses, phone numbers and URL tokens stay here. */
export const sentryScrubbing = {
  beforeSend: scrubSentryEvent,
  beforeSendSpan: scrubSpan,
  beforeBreadcrumb: scrubBreadcrumb,
}
