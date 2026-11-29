// @vitest-environment node
import { sql } from '@payloadcms/db-postgres'
import { getPayload, Payload } from 'payload'
import config from '@/payload.config'

import { afterEach, beforeAll, describe, expect, it } from 'vitest'

import { reportDb, resetReportDb } from '@/lib/db/report-db'

let payload: Payload

describe('Overview queries and the read replica (lib/db/report-db)', () => {
  beforeAll(async () => {
    payload = await getPayload({ config: await config })
  })

  afterEach(() => {
    delete process.env.DATABASE_URI_READ
    resetReportDb()
  })

  it('without DATABASE_URI_READ they run on the main database', () => {
    resetReportDb()
    expect(reportDb(payload)).toBe(payload.db.drizzle)
  })

  it('with it, on a pool of their own that answers queries', async () => {
    // The test database stands in for the replica — what matters is that it's a separate pool.
    process.env.DATABASE_URI_READ = process.env.DATABASE_URI
    resetReportDb()
    const db = reportDb(payload)
    expect(db).not.toBe(payload.db.drizzle)
    const { rows } = await db.execute<{ one: number }>(sql`SELECT 1 AS one`)
    expect(rows[0].one).toBe(1)
  })
})
