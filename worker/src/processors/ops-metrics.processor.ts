import { sql, type PostgresAdapter } from '@payloadcms/db-postgres'

import { cacheStatsKey } from '@/lib/cache'
import { cacheRedis } from '@/lib/cache/redis'
import { logger, serializeError } from '@/lib/logger'
import { EMAIL_QUEUE_NAME, HEAVY_QUEUE_NAME, QUEUE_NAME, SMS_QUEUE_NAME } from '@/lib/queue/contracts'
import { getEmailQueue, getHeavyQueue, getQueue, getSmsQueue } from '@/lib/queue/queues'

import { getWorkerPayload } from '../runtime/payload'

import type { OpsMetricsJobResult, QueueMetrics } from '@/lib/queue/contracts'
import type { Queue } from 'bullmq'

/** The window sign-ups are counted over — a minute is too noisy at the app's size. */
const REGISTRATION_WINDOW_MINUTES = 5

/** Each part is measured on its own: a database that doesn't answer still leaves the queue numbers. */
const measure = async <T>(part: string, run: () => Promise<T>): Promise<T | null> => {
  try {
    return await run()
  } catch (error) {
    logger.warn('Ops metric unavailable', { event: 'ops.metrics_part_failed', part, ...serializeError(error) })
    return null
  }
}

const secondsSince = (at: number | null | undefined, now: number) => (at ? Math.max(0, Math.round((now - at) / 1000)) : null)

async function queueMetrics(queue: Queue, now: number): Promise<QueueMetrics> {
  const counts = await queue.getJobCounts('waiting', 'active', 'delayed', 'failed')
  // Oldest first (asc): how long the head of the line has waited — a queue that is long but moving
  // has a young head, one that is stuck an old one.
  const [oldest] = await queue.getJobs(['waiting'], 0, 0, true)
  return {
    waiting: counts.waiting ?? 0,
    active: counts.active ?? 0,
    delayed: counts.delayed ?? 0,
    failed: counts.failed ?? 0,
    oldestWaitingSeconds: secondsSince(oldest?.timestamp, now),
  }
}

/**
 * The numbers the ops dashboard charts, once a minute, as one `ops.metrics` log line (info: it reaches
 * the log drain, not the database — SYSTEM_LOG_DB_LEVEL). Read-only and cheap: two indexed counts, a
 * few Redis calls. The cache counters are read and reset (GETDEL), so each line covers its minute.
 */
export const processOpsMetricsJob = async (): Promise<OpsMetricsJobResult> => {
  const payload = await getWorkerPayload()
  const db = (payload.db as unknown as PostgresAdapter).drizzle
  const now = Date.now()

  const [registrationsLast5Min, outboxOldestSeconds, queues, cache] = await Promise.all([
    measure('registrations', async () => {
      const { rows } = await db.execute(sql`
        SELECT count(*)::int AS n FROM registrations
        WHERE created_at > now() - make_interval(mins => ${REGISTRATION_WINDOW_MINUTES})`)
      return Number((rows[0] as { n?: number } | undefined)?.n ?? 0)
    }),
    measure('outbox', async () => {
      const { rows } = await db.execute(sql`
        SELECT extract(epoch FROM now() - min(created_at))::int AS age FROM outbox WHERE dispatched_at IS NULL`)
      const age = (rows[0] as { age?: number | null } | undefined)?.age
      return age == null ? null : Number(age)
    }),
    measure('queues', async () => {
      const entries = await Promise.all(
        (
          [
            [QUEUE_NAME, getQueue()],
            [EMAIL_QUEUE_NAME, getEmailQueue()],
            [SMS_QUEUE_NAME, getSmsQueue()],
            [HEAVY_QUEUE_NAME, getHeavyQueue()],
          ] as const
        ).map(async ([name, queue]) => [name, await queueMetrics(queue as unknown as Queue, now)] as const),
      )
      return Object.fromEntries(entries)
    }),
    measure('cache', async () => {
      const redis = cacheRedis()
      if (!redis) return null
      const [hits, misses] = await Promise.all([
        redis.getdel(cacheStatsKey('reference', 'hit')),
        redis.getdel(cacheStatsKey('reference', 'miss')),
      ])
      const h = Number(hits ?? 0)
      const m = Number(misses ?? 0)
      return { hits: h, misses: m, hitRatio: h + m > 0 ? Math.round((h / (h + m)) * 1000) / 1000 : null }
    }),
  ])

  const result: OpsMetricsJobResult = { registrationsLast5Min, outboxOldestSeconds, queues, cache }
  logger.info('Ops metrics', { event: 'ops.metrics', ...result })
  return result
}
