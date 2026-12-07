import type { Pool } from 'pg'

const handled = new WeakSet<Pool>()

/**
 * A pooled connection that dies while idle (Neon's pooler restarting, "server conn crashed?", a
 * network blip) makes pg emit 'error' on the Pool. Without a listener Node turns that into an uncaught
 * exception and takes the whole process down with every request in it. The broken client is already
 * dropped from the pool and the next query opens a new one, so a warning is all it deserves.
 *
 * console, not lib/logger: its sink writes to this very database, which is what just failed.
 */
export function handleIdlePoolErrors(pool: Pool | undefined, name: string): void {
  if (!pool || handled.has(pool)) return
  handled.add(pool)
  pool.on('error', (err) => {
    console.warn(
      JSON.stringify({
        level: 'warn',
        message: 'Idle database connection failed — dropped from the pool',
        event: 'db.pool_idle_error',
        pool: name,
        error: err instanceof Error ? err.message : String(err),
      }),
    )
  })
}
