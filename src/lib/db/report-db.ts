import { drizzle } from '@payloadcms/db-postgres/drizzle/node-postgres'
import { Pool } from 'pg'

import { withVerifiedTls } from './connection-string'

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
 */
export function reportDb(payload: Payload): ReportDb {
  if (replica === undefined) {
    const url = process.env.DATABASE_URI_READ?.trim()
    replica = url
      ? drizzle(
          new Pool({
            connectionString: withVerifiedTls(url),
            // A few overview requests at a time — small, like the main pool on serverless.
            max: Number(process.env.DATABASE_READ_POOL_MAX) || 3,
            connectionTimeoutMillis: 10_000,
            idleTimeoutMillis: process.env.VERCEL ? 10_000 : 30_000,
          }),
        )
      : null
  }
  return replica ?? (payload.db as unknown as PostgresAdapter).drizzle
}

/** For tests: forget the pool, so a changed DATABASE_URI_READ is read again. */
export const resetReportDb = (): void => {
  replica = undefined
}
