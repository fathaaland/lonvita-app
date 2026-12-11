import { NextResponse } from 'next/server'
import { parseJsonBody } from '@/lib/api/body'
import { getPayload } from 'payload'

import config from '@payload-config'
import { writeAuditLog } from '@/collections/shared/auditLog'
import { canRequestExport } from '@/lib/exports/access'
import { EXPORT_RETENTION_DAYS, exportRequestSchema } from '@/lib/exports/contracts'
import { logger, serializeError } from '@/lib/logger'
import { correlationIdFromHeaders } from '@/lib/logger/correlation'
import { enqueueGenerateExport } from '@/lib/queue/queues'
import { consumeRateLimit } from '@/lib/security/rate-limit'
import { authUser } from '@/lib/auth/request-user'

/** One person rarely needs more than a couple of files in flight — the rest just queue behind them. */
const MAX_PENDING_PER_USER = 3
const RATE_LIMIT = { max: 20, windowSeconds: 60 * 60 }

/** Queued or processing for longer than this, an export is taken as lost — rendering takes minutes. */
const STALE_EXPORT_MS = 30 * 60 * 1000

/**
 * Asks the worker for a report file. Answers immediately with the `exports` row id; the client
 * polls GET /api/exports/:id and downloads through /api/exports/:id/download once it's done.
 *
 * POST /api/exports  { kind, format, params } → { id }
 */
export async function POST(request: Request) {
  const payload = await getPayload({ config })
  const { user } = await authUser(payload, request.headers)
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const parsed = await parseJsonBody(request, exportRequestSchema, { message: 'Neplatný požadavek na export.' })
  if (!parsed.ok) return parsed.response
  const exportRequest = parsed.data

  const access = await canRequestExport(payload, user, exportRequest)
  if (access === 'missing') return NextResponse.json({ error: 'Záznam neexistuje.' }, { status: 404 })
  if (access === 'forbidden') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  // One the worker never finished (it was restarted mid-render, or the job got lost) would otherwise
  // count as pending until it expires in a week — failed now, so it no longer blocks a new one. Should
  // its job still run, it renders it all the same (generate-export skips only a done one).
  await payload.update({
    collection: 'exports',
    where: {
      and: [
        { owner: { equals: user.id } },
        { status: { in: ['queued', 'processing'] } },
        { updatedAt: { less_than: new Date(Date.now() - STALE_EXPORT_MS).toISOString() } },
      ],
    },
    data: { status: 'failed', error: 'Export se nepodařilo dokončit — zkuste to prosím znovu.' },
    overrideAccess: true,
  })

  const pending = await payload.count({
    collection: 'exports',
    where: { owner: { equals: user.id }, status: { in: ['queued', 'processing'] } },
    overrideAccess: true,
  })
  if (pending.totalDocs >= MAX_PENDING_PER_USER) {
    return NextResponse.json({ error: 'Počkejte na dokončení předchozích exportů.' }, { status: 429 })
  }

  const limit = await consumeRateLimit({ namespace: 'exports', identifier: String(user.id), ...RATE_LIMIT })
  if (!limit.allowed) {
    return NextResponse.json(
      { error: 'Příliš mnoho exportů, zkuste to později.' },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfter) } },
    )
  }

  const record = await payload.create({
    collection: 'exports',
    data: {
      owner: user.id,
      kind: exportRequest.kind,
      format: exportRequest.format,
      params: exportRequest.params,
      status: 'queued',
      expiresAt: new Date(Date.now() + EXPORT_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString(),
    },
    overrideAccess: true,
  })

  try {
    await enqueueGenerateExport(
      { exportId: record.id },
      // The row's creation time in the id too: after a database reset ids start over, and a finished
      // job of an old export with the same number (kept a day) would swallow this one unrun.
      { jobId: `generate-export-${record.id}-${new Date(record.createdAt).getTime()}`, correlationId: correlationIdFromHeaders(request.headers) },
    )
  } catch (error) {
    // Without the job the row would sit in "queued" forever and the dialog would poll until it gives up.
    await payload
      .update({
        collection: 'exports',
        id: record.id,
        data: { status: 'failed', error: 'Frontu se nepodařilo zastihnout.' },
        overrideAccess: true,
      })
      .catch(() => undefined)
    logger.error('Export enqueue failed', { event: 'export.enqueue_failed', exportId: record.id, ...serializeError(error) })
    return NextResponse.json({ error: 'Export se teď nepodařilo spustit, zkuste to znovu.' }, { status: 503 })
  }

  // A file with people's names and attendance leaving the app — the row goes after a week
  // (cleanup-exports), this is what still says who took what.
  const params = exportRequest.params as { municipalityId?: string; organizationId?: string }
  writeAuditLog(payload, {
    source: request,
    action: 'exports.request',
    actor: user.id,
    targetCollection: 'exports',
    targetId: record.id,
    municipality: Number(params.municipalityId) || null,
    metadata: { kind: exportRequest.kind, format: exportRequest.format, params: exportRequest.params },
  })

  logger.info('Export requested', {
    event: 'export.requested',
    exportId: record.id,
    userId: user.id,
    kind: exportRequest.kind,
    format: exportRequest.format,
  })
  return NextResponse.json({ id: record.id })
}
