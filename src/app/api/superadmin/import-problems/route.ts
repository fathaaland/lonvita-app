import { NextResponse } from 'next/server'
import { getPayload } from 'payload'

import config from '@payload-config'
import { logger, serializeError } from '@/lib/logger'
import { relationNumber } from '@/lib/relations'
import { authUser } from '@/lib/auth/request-user'

/** How far back the runs are summed up. */
const DAYS = 30
const DAY_MS = 24 * 60 * 60 * 1000

export type ImportProblemRow = {
  sourceId: number
  label: string
  url: string
  municipalityId: number | null
  municipalityName: string | null
  enabled: boolean
  format: string | null
  lastRunAt: string | null
  lastSuccessAt: string | null
  lastError: string | null
  lastErrorCode: string | null
  consecutiveFailures: number
  runs: number
  failedRuns: number
  /** Failed or skipped runs of the period by their error code ("truncated", "token_cap", …). */
  errorCodes: Record<string, number>
  found: number
  created: number
  inputTokens: number
  costUsd: number
}

/**
 * Every event source with how its reads went over the last DAYS days — the failed ones, why (cut-off
 * answers, the run's token cap, robots.txt, the web down), what it cost — the ones with a problem
 * first. For the platform's admins, to tune the sources that need it.
 *
 * GET /api/superadmin/import-problems
 */
export async function GET(request: Request) {
  const payload = await getPayload({ config })
  const { user } = await authUser(payload, request.headers)
  if (!user || user.role !== 'admin') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  try {
    const since = new Date(Date.now() - DAYS * DAY_MS).toISOString()
    const [sources, runs, municipalities] = await Promise.all([
      payload.find({
        collection: 'event-sources',
        select: {
          label: true,
          url: true,
          municipality: true,
          enabled: true,
          format: true,
          lastRunAt: true,
          lastSuccessAt: true,
          lastError: true,
          lastErrorCode: true,
          consecutiveFailures: true,
        },
        depth: 0,
        pagination: false,
        overrideAccess: true,
      }),
      payload.find({
        collection: 'import-runs',
        where: { and: [{ startedAt: { greater_than_equal: since } }, { source: { exists: true } }] },
        select: {
          source: true,
          status: true,
          errorCode: true,
          found: true,
          created: true,
          inputTokens: true,
          costUsd: true,
        },
        depth: 0,
        pagination: false,
        overrideAccess: true,
      }),
      payload.find({
        collection: 'municipalities',
        select: { name: true },
        depth: 0,
        pagination: false,
        overrideAccess: true,
      }),
    ])

    const names = new Map(municipalities.docs.map((m) => [m.id, m.name]))
    const rows = new Map<number, ImportProblemRow>()
    for (const s of sources.docs) {
      const municipalityId = relationNumber(s.municipality)
      rows.set(s.id, {
        sourceId: s.id,
        label: s.label ?? s.url,
        url: s.url,
        municipalityId,
        municipalityName: municipalityId ? (names.get(municipalityId) ?? null) : null,
        enabled: s.enabled !== false,
        format: s.format ?? null,
        lastRunAt: s.lastRunAt ?? null,
        lastSuccessAt: s.lastSuccessAt ?? null,
        lastError: s.lastError ?? null,
        lastErrorCode: s.lastErrorCode ?? null,
        consecutiveFailures: s.consecutiveFailures ?? 0,
        runs: 0,
        failedRuns: 0,
        errorCodes: {},
        found: 0,
        created: 0,
        inputTokens: 0,
        costUsd: 0,
      })
    }
    for (const run of runs.docs) {
      const row = rows.get(relationNumber(run.source) ?? -1)
      if (!row) continue
      row.runs++
      row.found += run.found ?? 0
      row.created += run.created ?? 0
      row.inputTokens += run.inputTokens ?? 0
      row.costUsd += run.costUsd ?? 0
      if (run.status === 'failed' || run.status === 'skipped') {
        row.failedRuns++
        const code = run.errorCode || 'unknown'
        row.errorCodes[code] = (row.errorCodes[code] ?? 0) + 1
      }
    }

    const problems = (r: ImportProblemRow) => r.consecutiveFailures * 10 + r.failedRuns
    const list = [...rows.values()].sort(
      (a, b) => problems(b) - problems(a) || b.costUsd - a.costUsd || a.label.localeCompare(b.label, 'cs'),
    )
    return NextResponse.json({ days: DAYS, rows: list })
  } catch (error) {
    logger.error('Import problems overview failed', { event: 'import.problems_failed', ...serializeError(error) })
    return NextResponse.json({ error: 'Přehled se nepodařilo načíst.' }, { status: 500 })
  }
}
