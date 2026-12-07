import { drizzle } from '@payloadcms/db-postgres/drizzle/node-postgres'
import { Pool } from 'pg'

import { withVerifiedTls } from './connection-string'
import { handleIdlePoolErrors } from './pool-errors'

import type { PostgresAdapter } from '@payloadcms/db-postgres'
import type { Payload } from 'payload'

type ReportDb = Pick<PostgresAdapter['drizzle'], 'execute'>

let replica: ReportDb | null | undefined

/**
 * Where an overview's aggregate queries run: the read replica named by DATABASE_URI_READ (a Neon read
 * replica's pooled host), or the main database when there is none. A usage dashboard summing a year
 * of the ledger then doesn't compete with sign-ups for the same compute.
 *
 * For what is only shown, never decided on: a replica is a moment behind, so a cap, a quota or an
 * invoice keeps reading `payload.db.drizzle` (the primary). Outside any transaction by design.
 *
 * Not the postgres adapter's own `readReplicas`: that sends every read outside a transaction to the
 * replica, the hooks' quota checks and find-then-create guards included — a replica a moment behind
 * would let them decide on old rows. Here a route opts in, one read at a time.
 */
export function reportDb(payload: Payload): ReportDb {
  if (replica === undefined) {
    const url = replicaUrl()
    if (url) {
      const pool = new Pool({
        connectionString: withVerifiedTls(url),
        // A few overview requests at a time — small, like the main pool on serverless.
        max: Number(process.env.DATABASE_READ_POOL_MAX) || 3,
        connectionTimeoutMillis: 10_000,
        idleTimeoutMillis: process.env.VERCEL ? 10_000 : 30_000,
      })
      handleIdlePoolErrors(pool, 'replica')
      replica = drizzle(pool)
    } else {
      replica = null
    }
  }
  return replica ?? (payload.db as unknown as PostgresAdapter).drizzle
}

/** DATABASE_URI_READ when it is a usable Postgres URL. Anything else (a placeholder left in .env, a
 * typo) is the main database — a public route reading counts must not fail on a bad optional setting. */
export function replicaUrl(raw = process.env.DATABASE_URI_READ): string | null {
  const value = raw?.trim()
  if (!value) return null
  try {
    const url = new URL(value)
    if ((url.protocol === 'postgres:' || url.protocol === 'postgresql:') && url.hostname) return value
  } catch {
    // not a URL
  }
  console.warn(JSON.stringify({ level: 'warn', message: 'DATABASE_URI_READ is not a Postgres URL — reading from the main database', event: 'db.read_replica_invalid' }))
  return null
}

/** For tests: forget the pool, so a changed DATABASE_URI_READ is read again. */
export const resetReportDb = (): void => {
  replica = undefined
}
