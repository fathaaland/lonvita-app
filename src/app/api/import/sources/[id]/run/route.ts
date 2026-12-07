import { NextResponse } from 'next/server'
import { getPayload } from 'payload'

import config from '@payload-config'
import { mayManageImport } from '@/collections/access/import'
import { aiImportRateLimited, importsPaused } from '@/lib/import/routes'
import { enqueueImportEvents } from '@/lib/queue/queues'
import { IMPORT_LIMITS } from '@/lib/import/contracts'
import { consumeRateLimit } from '@/lib/security/rate-limit'
import { isReadOnly, servicesHeld, writeRefusedMessage } from '@/lib/billing/status'
import { relationId } from '@/lib/relations'
import { authUser } from '@/lib/auth/request-user'

/**
 * Reads an event source now instead of at the next scheduled pass — "Projít teď" next to it.
 * For the obec's admin who looks after the source (access/import).
 *
 * POST /api/import/sources/:id/run → { queued: true }
 */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params
  const payload = await getPayload({ config })
  const { user } = await authUser(payload, request.headers)
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const source = await payload
    .findByID({ collection: 'event-sources', id, depth: 0, overrideAccess: true })
    .catch(() => null)
  if (!source) return NextResponse.json({ error: 'Zdroj neexistuje.' }, { status: 404 })
  if (!(await mayManageImport(payload, user, source))) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }
  if (!source.enabled) return NextResponse.json({ error: 'Zdroj je vypnutý.' }, { status: 409 })
  // A suspended (or read-only) obec takes nothing new on — not even candidates from a free iCal read.
  const obecId = relationId(source.municipality)
  const obec = obecId
    ? await payload.findByID({ collection: 'municipalities', id: obecId, select: { billingStatus: true }, depth: 0, overrideAccess: true }).catch(() => null)
    : null
  if (user.role !== 'admin' && isReadOnly(obec?.billingStatus)) {
    return NextResponse.json({ error: writeRefusedMessage(obec?.billingStatus) }, { status: 403 })
  }
  if (servicesHeld(obec?.billingStatus)) {
    return NextResponse.json({ error: 'Služby obce jsou pozastavené.' }, { status: 403 })
  }

  const paused = await importsPaused(payload)
  if (paused) return paused
  const limited = await aiImportRateLimited(user.id, obecId ?? source.id)
  if (limited) return limited
  // A full pass may cost an AI read of the page and of its events' own pages — a few a day.
  const perSource = await consumeRateLimit({
    namespace: 'import-source-manual',
    identifier: String(source.id),
    max: IMPORT_LIMITS.manualRunsPerSourcePerDay,
    windowSeconds: 24 * 60 * 60,
  })
  if (!perSource.allowed) {
    return NextResponse.json(
      { error: 'Tenhle zdroj jste dnes kontrolovali už několikrát — zkuste to prosím zítra.' },
      { status: 429, headers: { 'Retry-After': String(perSource.retryAfter) } },
    )
  }

  // A click twice in a row is one read.
  await enqueueImportEvents(
    { kind: 'source', sourceId: source.id, trigger: 'manual', requestedBy: user.id },
    { deduplication: { id: `import-source-run-${source.id}`, ttl: 60_000 } },
  )
  // The panel shows it waiting until the worker picks it up.
  await payload.update({
    collection: 'event-sources',
    id: source.id,
    data: { queuedAt: new Date().toISOString() },
    overrideAccess: true,
  })
  return NextResponse.json({ queued: true })
}
