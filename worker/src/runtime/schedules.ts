// The schedules live with the queue contracts (src/lib/queue/schedules) — /api/health reads them too.
export { RETIRED_SCHEDULES, WORKER_SCHEDULES, scheduleOf, type WorkerSchedule } from '@/lib/queue/schedules'
