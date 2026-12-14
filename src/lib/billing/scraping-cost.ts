import { sql } from '@payloadcms/db-postgres'
import type { Payload } from 'payload'

/**
 * What the import AI cost the platform, per obec — the usage-events ledger (every call metered by
 * lib/import/usage), in USD. Never billed: an obec pays for its package, whose AI credit
 * (lib/billing/ai-credit) is what these costs are taken off. This is how the platform sees its margin.
 */
export async function importAiCostUsd(
  payload: Payload,
  from: Date,
  to: Date,
  municipalityId?: number,
): Promise<Map<number, number>> {
  const { rows } = await payload.db.drizzle.execute<{ municipality_id: number; cost: string | null }>(sql`
    SELECT municipality_id, COALESCE(SUM(cost_usd), 0) AS cost
    FROM usage_events
    WHERE created_at >= ${from.toISOString()}
      AND created_at < ${to.toISOString()}
      AND municipality_id IS NOT NULL
      ${municipalityId !== undefined ? sql`AND municipality_id = ${municipalityId}` : sql``}
    GROUP BY municipality_id
  `)
  return new Map(rows.map((r) => [Number(r.municipality_id), Number(r.cost ?? 0)]))
}
