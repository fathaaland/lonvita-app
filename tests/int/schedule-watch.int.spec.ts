// @vitest-environment node
import { describe, it, expect, beforeEach } from 'vitest'

import { GET as health } from '@/app/api/health/route'
import { getClient } from '@/lib/health/heartbeat'
import { lastDueAt, noteScheduleRun, noteSchedulesRegistered, overdueSchedules } from '@/lib/health/schedule-runs'
import { WORKER_SCHEDULES, type WorkerSchedule } from '@/lib/queue/schedules'

const nightly: WorkerSchedule = { jobType: 'nightly' as never, pattern: '0 3 * * *', logEvent: '', logMessage: '' }
const everyMinute: WorkerSchedule = {
  jobType: 'relay' as never,
  pattern: '* * * * *',
  logEvent: '',
  logMessage: '',
  checkinMarginMinutes: 5,
  maxRuntimeMinutes: 5,
}

// 7. 12. 2026, 10:00 in Prague (UTC+1).
const MORNING = Date.parse('2026-12-07T09:00:00Z')
const TODAY_3AM = Date.parse('2026-12-07T02:00:00Z')

describe('Watch on the scheduled jobs (lib/health/schedule-runs)', () => {
  it('a nightly job is due at 3:00 Prague time, and counted only after its grace (margin + runtime)', () => {
    expect(lastDueAt(nightly, MORNING)).toBe(TODAY_3AM)
    // 3:45 — still within 30 + 60 minutes: yesterday's run is the one that must have finished.
    expect(lastDueAt(nightly, Date.parse('2026-12-07T02:45:00Z'))).toBe(TODAY_3AM - 24 * 3600_000)
  })

  it('overdue when the last success is older than the last due run', () => {
    const schedules = [nightly, everyMinute]
    const since = { nightly: MORNING - 30 * 24 * 3600_000, relay: MORNING - 30 * 24 * 3600_000 }
    expect(overdueSchedules({ lastOk: { nightly: TODAY_3AM + 60_000, relay: MORNING - 60_000 }, since }, MORNING, schedules)).toEqual([])
    // Last night's run never succeeded.
    expect(overdueSchedules({ lastOk: { nightly: TODAY_3AM - 23 * 3600_000, relay: MORNING - 60_000 }, since }, MORNING, schedules)).toEqual(['nightly'])
    // The every-minute relay stopped 20 minutes ago.
    expect(overdueSchedules({ lastOk: { nightly: TODAY_3AM + 60_000, relay: MORNING - 20 * 60_000 }, since }, MORNING, schedules)).toEqual(['relay'])
  })

  it('a schedule registered after its last due time is not overdue yet; one never registered is', () => {
    const schedules = [nightly]
    expect(overdueSchedules({ lastOk: {}, since: { nightly: TODAY_3AM + 3600_000 } }, MORNING, schedules)).toEqual([])
    expect(overdueSchedules({ lastOk: {}, since: {} }, MORNING, schedules)).toEqual(['nightly'])
  })

  it('every real schedule parses', () => {
    for (const schedule of WORKER_SCHEDULES) expect(lastDueAt(schedule, MORNING), schedule.jobType).not.toBeNull()
  })

  describe('GET /api/health?scope=jobs', () => {
    const ask = async () => {
      const response = await health(new Request('http://localhost/api/health?scope=jobs'))
      return { status: response.status, body: (await response.json()) as { status: string; overdue: string[] | null } }
    }

    beforeEach(async () => {
      await getClient().del('lonvita:schedule:last-ok', 'lonvita:schedule:since')
    })

    it('503 with the overdue names while the worker has never registered the schedules', async () => {
      const { status, body } = await ask()
      expect(status).toBe(503)
      expect(body.status).toBe('overdue')
      expect(body.overdue).toContain('outbox-relay')
    })

    it('200 once each schedule is registered (or has run) since it was last due', async () => {
      await noteSchedulesRegistered(WORKER_SCHEDULES.map((s) => s.jobType), Date.now() - 60_000)
      expect((await ask()).status).toBe(200)
      // A run noted later doesn't change that.
      await noteScheduleRun(WORKER_SCHEDULES[0]!.jobType)
      expect(await ask()).toEqual({ status: 200, body: { status: 'ok', overdue: [] } })
    })
  })
})
