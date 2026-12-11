import { sql, type PostgresAdapter } from '@payloadcms/db-postgres'
import type { Payload } from 'payload'

/**
 * The same three limits scripts/neon-timeouts.sql sets on the lonvita_app role, applied by the app
 * itself to every transaction it opens. The role's defaults stay the first layer; this one holds where
 * they don't reach: a new Neon branch or a restored database nobody ran the script on, a connection
 * under another role, a role default someone RESET. Values kept equal to the script's on purpose.
 *
 *   lock_timeout                         10 s — a sign-up waits its turn on the event row, not forever
 *   statement_timeout                    30 s — a runaway query fails instead of holding its connection
 *   idle_in_transaction_session_timeout  60 s — a transaction left open gives its row locks back
 */
export const TRANSACTION_TIMEOUTS = {
  lock: '10s',
  statement: '30s',
  idleInTransaction: '60s',
} as const

type TimedAdapter = Pick<PostgresAdapter, 'beginTransaction' | 'rollbackTransaction'> & {
  sessions?: Record<string, { db?: { execute: (query: unknown) => Promise<unknown> } }>
}

/**
 * `payload migrate` (and migrate:status, migrate:fresh…) — not bounded: a migration may build an index
 * on a big table for longer than 30 s, and sets its own `SET LOCAL lock_timeout` (check-migration-
 * lock-timeout). PAYLOAD_MIGRATING can't tell them apart: the worker sets it too, to skip the seed.
 */
export const isMigrationCommand = (argv: readonly string[] = process.argv): boolean =>
  argv.some((arg) => arg === 'migrate' || arg.startsWith('migrate:'))

const installed = new WeakSet<object>()

/**
 * Wraps `payload.db.beginTransaction` once, so every transaction gets the limits as `SET LOCAL`
 * (`set_config(…, true)`) — the explicit ones (initTransaction in routes) and the ones Payload opens
 * on its own for create/update/delete alike. Transaction-local on purpose: behind Neon's pooler
 * (PgBouncer, transaction mode) a session-wide SET would stick to a server connection other clients
 * then get. One extra round trip per transaction. Call from onInit; a second call is a no-op.
 */
export function installTransactionTimeouts(payload: Payload, argv: readonly string[] = process.argv): void {
  const adapter = payload.db as unknown as TimedAdapter
  if (installed.has(adapter) || isMigrationCommand(argv)) return
  const begin = adapter.beginTransaction?.bind(adapter)
  if (!begin) return
  installed.add(adapter)

  adapter.beginTransaction = async (options) => {
    const id = await begin(options)
    if (id == null) return id
    try {
      const session = adapter.sessions?.[String(id)]?.db
      if (!session) throw new Error('Transaction session not found')
      await session.execute(sql`
        SELECT
          set_config('lock_timeout', ${TRANSACTION_TIMEOUTS.lock}, true),
          set_config('statement_timeout', ${TRANSACTION_TIMEOUTS.statement}, true),
          set_config('idle_in_transaction_session_timeout', ${TRANSACTION_TIMEOUTS.idleInTransaction}, true)`)
      return id
    } catch (error) {
      // A transaction without its limits is not handed out — rolled back, and the caller sees the error.
      await adapter.rollbackTransaction(id).catch(() => undefined)
      throw error
    }
  }
}
