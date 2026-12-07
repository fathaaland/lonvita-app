import { CronExpressionParser } from 'cron-parser'

import { APP_TIME_ZONE } from '@/lib/date'
import { getClient } from '@/lib/health/heartbeat'
import { WORKER_SCHEDULES, type WorkerSchedule } from '@/lib/queue/schedules'

/**
 * When each scheduled job (lib/queue/schedules) last ran through — the watch on the night jobs that
 * doesn't depend on Sentry's plan: the worker notes every successful run, /api/health?scope=jobs
 * turns 503 when a run is overdue, and an uptime monitor (Better Stack) on that URL alerts. A job that
 * fails, hangs or never starts (the worker down, Redis lost the schedule) all look the same here: its
 * last success is older than its last due time.
 */

const LAST_OK_KEY = 'lonvita:schedule:last-ok'
/** When the worker first registered the schedule — a job that hasn't been due since isn't overdue. */
const SINCE_KEY = 'lonvita:schedule:since'

/** Same defaults as the Sentry monitor (worker runtime/spawn-worker). */
const DEFAULT_MARGIN_MINUTES = 30
const DEFAULT_MAX_RUNTIME_MINUTES = 60

export async function noteScheduleRun(jobType: string, now = Date.now()): Promise<void> {
  await getClient().hset(LAST_OK_KEY, jobType, String(now))
}

export async function noteSchedulesRegistered(jobTypes: readonly string[], now = Date.now()): Promise<void> {
  const pipeline = getClient().pipeline()
  for (const jobType of jobTypes) pipeline.hsetnx(SINCE_KEY, jobType, String(now))
  await pipeline.exec()
}

export type ScheduleRuns = { lastOk: Record<string, number>; since: Record<string, number> }

const numbers = (hash: Record<string, string>): Record<string, number> =>
  Object.fromEntries(Object.entries(hash).map(([k, v]) => [k, Number(v)]).filter(([, v]) => Number.isFinite(v)))

export async function readScheduleRuns(): Promise<ScheduleRuns> {
  const [lastOk, since] = await Promise.all([getClient().hgetall(LAST_OK_KEY), getClient().hgetall(SINCE_KEY)])
  return { lastOk: numbers(lastOk), since: numbers(since) }
}

/** The last time the schedule was due that its run should have finished by `now`, or null. */
export function lastDueAt(schedule: Pick<WorkerSchedule, 'pattern' | 'checkinMarginMinutes' | 'maxRuntimeMinutes'>, now: number): number | null {
  const graceMs = ((schedule.checkinMarginMinutes ?? DEFAULT_MARGIN_MINUTES) + (schedule.maxRuntimeMinutes ?? DEFAULT_MAX_RUNTIME_MINUTES)) * 60_000
  try {
    return CronExpressionParser.parse(schedule.pattern, { currentDate: new Date(now - graceMs), tz: APP_TIME_ZONE }).prev().getTime()
  } catch {
    return null
  }
}

/**
 * The scheduled jobs whose last due run hasn't succeeded. A schedule the worker never registered
 * (no `since`) is overdue too once it was due — it should be there from the worker's first boot.
 */
export function overdueSchedules(runs: ScheduleRuns, now = Date.now(), schedules: readonly WorkerSchedule[] = WORKER_SCHEDULES): string[] {
  return schedules
    .filter((schedule) => {
      const due = lastDueAt(schedule, now)
      if (due === null) return false
      const seen = Math.max(runs.lastOk[schedule.jobType] ?? 0, runs.since[schedule.jobType] ?? 0)
      return seen < due
    })
    .map((schedule) => schedule.jobType)
}
