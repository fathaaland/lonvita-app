// @vitest-environment node
import { getPayload, type Payload } from 'payload'
import type { PostgresAdapter } from '@payloadcms/db-postgres'
import { beforeAll, describe, expect, it } from 'vitest'

import { pressureReasons, readDatabasePressure, type DatabaseCounters, type PoolCounters } from '@/lib/health/db-pressure'
import config from '@/payload.config'

const calm: DatabaseCounters = { max_connections: 100, total: 20, oldest_blocked_seconds: 0, oldest_idle_in_transaction_seconds: 0 }
const roomy: PoolCounters = { max: 5, total: 3, waiting: 0 }

describe('Database pressure (lib/health/db-pressure — /api/health)', () => {
  it('a database with room to spare is fine', () => {
    expect(pressureReasons(calm, roomy)).toEqual([])
  })

  it('90 % of max_connections in use is saturation', () => {
    expect(pressureReasons({ ...calm, total: 89 }, roomy)).toEqual([])
    expect(pressureReasons({ ...calm, total: 90 }, roomy)).toEqual(['connections'])
  })

  it("this instance's pool all taken with requests waiting is starvation; all taken without a queue is not", () => {
    expect(pressureReasons(calm, { max: 5, total: 5, waiting: 0 })).toEqual([])
    expect(pressureReasons(calm, { max: 5, total: 5, waiting: 2 })).toEqual(['pool'])
  })

  it('a lock wait of 30 s and a transaction idle for a minute are reported each', () => {
    expect(pressureReasons({ ...calm, oldest_blocked_seconds: 30, oldest_idle_in_transaction_seconds: 60 }, roomy)).toEqual([
      'blocked',
      'idle_in_transaction',
    ])
  })

  describe('against the real database', () => {
    let payload: Payload
    beforeAll(async () => {
      payload = await getPayload({ config: await config })
    })

    it('reads the counters through the pool the app itself uses', async () => {
      const result = await readDatabasePressure((payload.db as unknown as PostgresAdapter).pool)
      expect(result.database.max_connections).toBeGreaterThan(0)
      expect(result.database.total).toBeGreaterThan(0)
      expect(result.pool.max).toBeGreaterThan(0)
      expect(result.reasons).toEqual([])
    })
  })
})
