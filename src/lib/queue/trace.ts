/**
 * The Sentry trace a job continues (worker runtime/spawn-worker): the span of the web request or job
 * that enqueued it, so one trace runs from the click to the e-mail or SMS that went out.
 *
 * A registry, not an import: this module is shared by the app (@sentry/nextjs) and the worker
 * (@sentry/node), and lib/queue must not pull either SDK in. Each side registers its own
 * `Sentry.getTraceData` at start-up; unregistered (tests, Sentry off) jobs carry no trace.
 */
export type JobTrace = { sentryTrace?: string; baggage?: string }

/** The shape of `Sentry.getTraceData()` in both SDKs. */
type TraceData = { 'sentry-trace'?: string; baggage?: string }

let source: () => TraceData = () => ({})

export const setQueueTraceSource = (next: () => TraceData): void => {
  source = next
}

/** What goes on the job — nothing when there is no active trace. Never throws. */
export const currentJobTrace = (): JobTrace | undefined => {
  try {
    const data = source()
    const sentryTrace = data['sentry-trace']
    if (!sentryTrace) return undefined
    return { sentryTrace, ...(data.baggage ? { baggage: data.baggage } : {}) }
  } catch {
    return undefined
  }
}
