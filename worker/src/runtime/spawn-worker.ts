import { DelayedError, UnrecoverableError, Worker } from 'bullmq'

import { logger, serializeError } from '@/lib/logger'
import { runWithCorrelationId } from '@/lib/logger/correlation'
import { workerOptions } from '@/lib/queue/options'
import { isAllowedOnQueue, payloadProblem } from '@/lib/queue/payload-schemas'
import { queueConnectionOptions } from '@/lib/valkey/client'

import { APP_TIME_ZONE } from '@/lib/date'
import { noteScheduleRun } from '@/lib/health/schedule-runs'

import { dispatchJobByType } from './job-dispatcher'
import { isNewerThanThisWorker, NEWER_JOB_RETRY_MS, NEWER_JOB_STUCK_MS } from './job-version'
import { ProviderRateLimitedError } from './provider-errors'
import { scheduleOf } from './schedules'
import { Sentry } from './sentry'

import type { JobName, QueueJobEnvelope } from '@/lib/queue/contracts'

const getConcurrency = (): number => {
  const envValue = process.env.WORKER_QUEUE_CONCURRENCY
  const parsed = Number(envValue)
  if (envValue && Number.isInteger(parsed) && parsed > 0) {
    return parsed
  }
  return 5
}

export type QueueWorker = { name: string; close: () => Promise<void>; isRunning: () => boolean }

export type SpawnQueueWorkerOptions = {
  queueName: string
  /** Jobs in flight at once in this process; WORKER_QUEUE_CONCURRENCY (default 5) when unset. */
  concurrency?: number
  /** At most `max` jobs per `duration` ms across every replica — the provider's own rate limit. */
  limiter?: { max: number; duration: number }
  /** Lock and stall settings; the shared workerOptions when unset (heavyWorkerOptions for the heavy queue). */
  lock?: typeof workerOptions
}

export const spawnQueueWorker = ({ queueName, concurrency = getConcurrency(), limiter, lock = workerOptions }: SpawnQueueWorkerOptions): QueueWorker => {
  const worker: Worker<QueueJobEnvelope, unknown, JobName> = new Worker<QueueJobEnvelope, unknown, JobName>(
    queueName,
    async (job, token) => {
      // Written by newer code than this worker runs (lib/queue/contracts JOB_VERSION): the app was
      // deployed first and this worker is about to be replaced. Back to the queue for a minute — not a
      // failure, no try used up — until the new worker takes it.
      if (isNewerThanThisWorker(job.data)) {
        const waiting = Date.now() - job.timestamp
        const fields = { event: 'queue.job_newer_version', jobId: job.id, jobType: job.data.jobType, jobVersion: job.data.v, waitingMs: waiting }
        if (waiting > NEWER_JOB_STUCK_MS) logger.error('Job from newer code still waiting — is the new worker deployed?', fields)
        else logger.warn('Job from newer code — deferred until the new worker runs', fields)
        await job.moveToDelayed(Date.now() + NEWER_JOB_RETRY_MS, token)
        throw new DelayedError()
      }
      // A job on a dedicated queue it doesn't belong to, or a payload the processor can't work with
      // (lib/queue/payload-schemas): failed for good, saying what's wrong — retrying changes neither.
      if (!isAllowedOnQueue(queueName, job.data.jobType)) {
        throw new UnrecoverableError(`Job type ${String(job.data.jobType)} does not belong on queue ${queueName}`)
      }
      const problem = payloadProblem(job.data)
      if (problem) throw new UnrecoverableError(`Invalid ${String(job.data.jobType)} job: ${problem}`)
      // Re-enter the trace the web request started: everything the processors log from here
      // on carries the same correlationId as the HTTP request that enqueued the job, so a
      // failed e-mail on Railway lines up with the click on Vercel that asked for it.
      // …and the Sentry trace (lib/queue/trace): the job is a span of the request that asked for it.
      const dispatch = () =>
        runWithCorrelationId(job.data.correlationId ?? 'no-correlation-id', () =>
          dispatchJobByType(job.data, {
            jobId: job.id,
            attemptsMade: job.attemptsMade,
            attempts: job.opts.attempts,
            enqueuedAt: job.timestamp,
          }),
        )
      const run = () =>
        Sentry.continueTrace({ sentryTrace: job.data.trace?.sentryTrace, baggage: job.data.trace?.baggage }, () =>
          Sentry.startSpan(
            {
              name: `queue.process ${job.data.jobType}`,
              op: 'queue.process',
              attributes: {
                'messaging.system': 'bullmq',
                'messaging.destination.name': queueName,
                'messaging.message.id': job.id ?? '',
                'messaging.message.retry.count': job.attemptsMade,
                // Time in the queue — how long the job waited before a worker took it.
                'messaging.message.receive.latency': Math.max(0, Date.now() - job.timestamp),
              },
            },
            dispatch,
          ),
        )
      // A run of a schedule checks in with its Sentry cron monitor — a missed or failed run alerts.
      const schedule = job.repeatJobKey ? scheduleOf(job.data.jobType) : undefined
      try {
        if (!schedule) return await run()
        const result = await Sentry.withMonitor(`lonvita-worker-${schedule.jobType}`, run, {
          schedule: { type: 'crontab', value: schedule.pattern },
          timezone: APP_TIME_ZONE,
          checkinMargin: schedule.checkinMarginMinutes ?? 30,
          maxRuntime: schedule.maxRuntimeMinutes ?? 60,
        })
        // The watch that doesn't depend on Sentry's plan (lib/health/schedule-runs). Never fails the run.
        await noteScheduleRun(schedule.jobType).catch((error) =>
          logger.warn('Schedule run not noted', { event: 'worker.schedule_run_not_noted', jobType: schedule.jobType, ...serializeError(error) }),
        )
        return result
      } catch (error) {
        if (error instanceof ProviderRateLimitedError) {
          // The whole queue waits, and this job goes back without using up a try.
          await worker.rateLimit(error.retryAfterMs)
          throw Worker.RateLimitError()
        }
        throw error
      }
    },
    {
      connection: queueConnectionOptions,
      concurrency,
      ...(limiter ? { limiter } : {}),
      ...lock,
    },
  )

  worker.on('completed', (job, result) => {
    logger.info('Queue job completed', {
      event: 'queue.job_completed',
      jobId: job.id,
      jobType: job.data.jobType,
      correlationId: job.data.correlationId,
      result,
    })
  })

  worker.on('failed', (job, err) => {
    // UnrecoverableError ends a job at once, whatever attempts it had left — as lost as an exhausted one.
    const exhausted = job ? err.name === 'UnrecoverableError' || job.attemptsMade >= (job.opts?.attempts ?? 1) : undefined
    // Sentry hears of a job only once it's lost for good (a retry may still make it); no job data —
    // it carries addresses and texts.
    if (exhausted !== false) {
      Sentry.captureException(err, {
        tags: { queue: queueName, jobType: job?.data.jobType ?? 'unknown' },
        extra: { jobId: job?.id, attemptsMade: job?.attemptsMade, correlationId: job?.data.correlationId },
        fingerprint: ['queue-job-exhausted', queueName, job?.data.jobType ?? 'unknown'],
      })
    }
    logger.error('Queue job failed', {
      event: 'queue.job_failed',
      jobId: job?.id,
      jobType: job?.data.jobType,
      attemptsMade: job?.attemptsMade,
      // A job that has used up its attempts is gone for good unless somebody replays it — the
      // distinction decides whether this line needs acting on.
      exhausted,
      correlationId: job?.data.correlationId,
      ...serializeError(err),
    })
  })

  worker.on('stalled', (jobId) => {
    logger.warn('Queue job stalled', { event: 'queue.job_stalled', jobId })
  })

  worker.on('error', (err) => {
    Sentry.captureException(err, { tags: { queue: queueName }, fingerprint: ['queue-worker-error', queueName] })
    logger.error('Queue worker error', { event: 'queue.worker_error', ...serializeError(err) })
  })

  logger.info('Queue worker started', {
    event: 'queue.worker_started',
    queue: queueName,
    concurrency,
    limiter: limiter ?? null,
    ...lock,
  })

  return {
    name: worker.name,
    close: () => worker.close(),
    isRunning: () => worker.isRunning(),
  }
}
