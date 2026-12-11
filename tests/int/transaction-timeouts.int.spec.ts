// @vitest-environment node
import { sql } from '@payloadcms/db-postgres'
import { getPayload, type Payload } from 'payload'
import { beforeAll, describe, expect, it } from 'vitest'

import { isMigrationCommand, TRANSACTION_TIMEOUTS } from '@/lib/db/transaction-timeouts'
import config from '@/payload.config'

type Sessions = Record<string, { db: { execute: (q: unknown) => Promise<{ rows: Record<string, string>[] }> } }>

let payload: Payload

const settingsIn = async (transactionID: string | number) => {
  const session = (payload.db as unknown as { sessions: Sessions }).sessions[String(transactionID)].db
  const { rows } = await session.execute(sql`
    SELECT current_setting('lock_timeout') AS lock,
           current_setting('statement_timeout') AS statement,
           current_setting('idle_in_transaction_session_timeout') AS idle`)
  return rows[0]
}

describe('Every transaction is bounded by the app itself (lib/db/transaction-timeouts)', () => {
  beforeAll(async () => {
    payload = await getPayload({ config: await config })
  })

  it('a transaction gets the three limits as SET LOCAL', async () => {
    const id = await payload.db.beginTransaction()
    expect(id).not.toBeNull()
    try {
      expect(await settingsIn(id!)).toEqual({
        lock: TRANSACTION_TIMEOUTS.lock,
        statement: TRANSACTION_TIMEOUTS.statement,
        idle: '1min',
      })
    } finally {
      await payload.db.rollbackTransaction(id!)
    }
  })

  it('the limits end with the transaction — a pooled connection carries nothing over', async () => {
    const id = await payload.db.beginTransaction()
    await payload.db.commitTransaction(id!)
    const { rows } = await (payload.db as unknown as { drizzle: { execute: (q: unknown) => Promise<{ rows: Record<string, string>[] }> } })
      .drizzle.execute(sql`SELECT current_setting('statement_timeout') AS statement`)
    // The test database's own default, not the transaction's 30 s.
    expect(rows[0].statement).not.toBe(TRANSACTION_TIMEOUTS.statement)
  })

  it('`payload migrate` and its subcommands are left unbounded; anything else is not', () => {
    expect(isMigrationCommand(['node', 'payload', 'migrate'])).toBe(true)
    expect(isMigrationCommand(['node', 'payload', 'migrate:status'])).toBe(true)
    expect(isMigrationCommand(['node', 'worker/src/run.ts'])).toBe(false)
    expect(isMigrationCommand(['node', 'next', 'start'])).toBe(false)
  })
})
