import type { Pool } from 'pg'

/**
 * Whether the database is about to stop answering — the way it goes down under a rush: connections
 * used up, this process's pool queueing, a row lock held, a transaction left open. `SELECT 1` passes
 * until the moment none of it works any more; this turns 503 while there's still time to act.
 */

/** Share of the server's max_connections past which it is called saturated. */
export const SATURATION_THRESHOLD = 0.9
/** The role's statement_timeout is 30 s — a lock wait this long means something outside it holds the row. */
export const BLOCKED_SECONDS_THRESHOLD = 30
/** The role's idle_in_transaction_session_timeout is 60 s — past it, the limit isn't working. */
export const IDLE_IN_TRANSACTION_SECONDS_THRESHOLD = 60

export type DatabaseCounters = {
  max_connections: number
  total: number
  oldest_blocked_seconds: number
  oldest_idle_in_transaction_seconds: number
}

export type PoolCounters = { max: number; total: number; waiting: number }

export type PressureReason = 'connections' | 'pool' | 'blocked' | 'idle_in_transaction'

/**
 * Only this database's sessions. Without pg_read_all_stats a role sees `state` of its own sessions
 * only — the app's own, which are the ones that matter here; the count covers everyone's.
 */
export const DATABASE_COUNTERS_SQL = `
  SELECT
    current_setting('max_connections')::int AS max_connections,
    count(*)::int AS total,
    coalesce(max(extract(epoch FROM now() - query_start))
      FILTER (WHERE cardinality(pg_blocking_pids(pid)) > 0), 0)::int AS oldest_blocked_seconds,
    coalesce(max(extract(epoch FROM now() - xact_start))
      FILTER (WHERE state = 'idle in transaction'), 0)::int AS oldest_idle_in_transaction_seconds
  FROM pg_stat_activity
  WHERE datname = current_database()`

/** What is wrong, if anything — empty when the database is fine. */
export function pressureReasons(db: DatabaseCounters, pool: PoolCounters): PressureReason[] {
  const reasons: PressureReason[] = []
  if (db.total / Math.max(db.max_connections, 1) >= SATURATION_THRESHOLD) reasons.push('connections')
  // Every connection of this process's pool taken and requests waiting for one: starved right now,
  // however much room the server itself has left.
  if (pool.total >= pool.max && pool.waiting > 0) reasons.push('pool')
  if (db.oldest_blocked_seconds >= BLOCKED_SECONDS_THRESHOLD) reasons.push('blocked')
  if (db.oldest_idle_in_transaction_seconds >= IDLE_IN_TRANSACTION_SECONDS_THRESHOLD) reasons.push('idle_in_transaction')
  return reasons
}

/** Reads both counters — the query goes through the pool, so a starved pool times out (CHECK_TIMEOUT_MS). */
export async function readDatabasePressure(pool: Pool): Promise<{ reasons: PressureReason[]; database: DatabaseCounters; pool: PoolCounters }> {
  const { rows } = await pool.query<DatabaseCounters>(DATABASE_COUNTERS_SQL)
  const database = rows[0]
  if (!database) throw new Error('No database counters returned')
  const poolCounters: PoolCounters = { max: pool.options.max ?? 10, total: pool.totalCount, waiting: pool.waitingCount }
  return { reasons: pressureReasons(database, poolCounters), database, pool: poolCounters }
}
