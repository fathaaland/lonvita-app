import * as Sentry from '@sentry/nextjs'

import { setQueueTraceSource } from './src/lib/queue/trace'
import { sentryDsn, sentryEnvironment, sentryScrubbing, sentryTracesSampleRate } from './sentry.shared'

// No `dataCollection` / `sendDefaultPii` and no `includeLocalVariables`: requests and locals here
// carry citizens' personal data, which must not leave for a third party by default.
Sentry.init({
  dsn: sentryDsn,
  environment: sentryEnvironment,
  tracesSampleRate: sentryTracesSampleRate,
  ...sentryScrubbing,
})

// A job enqueued here carries this request's trace; the worker continues it (lib/queue/trace).
setQueueTraceSource(() => Sentry.getTraceData())
