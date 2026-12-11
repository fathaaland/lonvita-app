/**
 * A delayed job carries a record's id (an event, a registration) and fires days or weeks later. When
 * the database was reset in between (prod wiped 7. 12. 2026, load tests deleting their rows), ids start
 * over: the old job then fires on a new record that merely got the same number — a reminder about the
 * wrong event, at the old event's time. A job always comes after the record it is about, so one queued
 * before the record existed is from another database: skipped.
 *
 * A minute's slack for clocks: job.timestamp is the enqueuing process's clock, createdAt the app's.
 */
const CLOCK_SLACK_MS = 60_000

export const isFromBeforeRecord = (record: { createdAt?: string | null }, enqueuedAt: number | undefined): boolean => {
  if (!enqueuedAt || !record.createdAt) return false
  const created = new Date(record.createdAt).getTime()
  return Number.isFinite(created) && enqueuedAt < created - CLOCK_SLACK_MS
}
