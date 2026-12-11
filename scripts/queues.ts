/**
 * The four BullMQ queues of REDIS_URL — what's in them, and wiping them after a database reset.
 *
 *   pnpm tsx scripts/queues.ts                    counts per queue and state — changes nothing
 *   pnpm tsx scripts/queues.ts --obliterate --yes deletes every job of every queue, schedules included
 *
 * Why: a job carries ids and pre-rendered e-mails (recipient, text) of the database it was queued
 * against. Deleting rows or resetting the database cancels none of it — 10. 12. 2026, 913 delayed
 * reminders of deleted load-test users used up Resend's daily quota. After a reset (or wiping test
 * data), run this against the same Redis, then restart the worker: it registers its schedules
 * (lib/queue/schedules) again on boot.
 *
 * Uses REDIS_URL of the .env it runs with — the host is printed before anything is deleted.
 */
import 'dotenv/config'

import { getEmailQueue, getHeavyQueue, getQueue, getSmsQueue } from '../src/lib/queue/queues'

const STATES = ['waiting', 'delayed', 'active', 'prioritized', 'failed', 'completed'] as const

const queues = [getQueue(), getEmailQueue(), getSmsQueue(), getHeavyQueue()]
const target = (() => {
  try {
    return new URL(process.env.REDIS_URL ?? 'redis://localhost:6379').host
  } catch {
    return '(unreadable REDIS_URL)'
  }
})()

console.log(`Redis: ${target}\n`)
for (const queue of queues) {
  const counts = await queue.getJobCounts(...STATES)
  const schedulers = await queue.getJobSchedulersCount()
  console.log(`${queue.name.padEnd(16)} ${STATES.map((state) => `${state} ${counts[state] ?? 0}`).join(' · ')} · schedules ${schedulers}`)
}

if (process.argv.includes('--obliterate')) {
  if (!process.argv.includes('--yes')) {
    console.error(`\nNothing deleted. Add --yes to delete every job of these queues on ${target}.`)
    process.exit(1)
  }
  for (const queue of queues) {
    // force: active jobs too — after a reset they belong to a database that's gone.
    await queue.obliterate({ force: true })
    console.log(`${queue.name}: obliterated`)
  }
  console.log('\nDone. Restart the worker so it registers its schedules again.')
}

await Promise.all(queues.map((queue) => queue.close()))
process.exit(0)
