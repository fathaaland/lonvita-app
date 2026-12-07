import { NextResponse } from 'next/server'
import { getPayload } from 'payload'

import config from '@payload-config'
import { IMPORT_LIMITS, isImportFileType } from '@/lib/import/contracts'
import { sniffFileType } from '@/lib/import/fetch'
import { importOwnerFor } from '@/collections/access/import'
import { aiImportNotSubscribed, aiImportRateLimited, importsPaused } from '@/lib/import/routes'
import { importFileKey, uploadImportFile } from '@/lib/import/storage'
import { logger, serializeError } from '@/lib/logger'
import { enqueueImportEvents } from '@/lib/queue/queues'
import { authUser } from '@/lib/auth/request-user'

/** Longer than the project's default (Vercel → Settings → Functions): Stores an uploaded program (a PDF, a photo) for the worker. */
export const maxDuration = 60

/** The file's cap plus room for the multipart envelope and the obec's id. */
const MAX_REQUEST_BYTES = IMPORT_LIMITS.fileMaxBytes + 64 * 1024

/**
 * A program as a file — a PDF of the zpravodaj, a photo of a poster. Stored for the worker (S3, until
 * it's read), which reads it with the AI; whoever sent it is notified once its events wait in their Import.
 *
 * POST /api/import/file  multipart { municipalityId, file } → { queued: true, jobId }
 * (`jobId`: its ImportRuns record shows how it went — the panel watches it)
 */
export async function POST(request: Request) {
  const payload = await getPayload({ config })
  const { user } = await authUser(payload, request.headers)
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // Refused before the body is read: formData() would buffer and parse all of it first (up to the
  // 25 MB the proxy lets through) only for the file to be turned down below.
  // A browser always says how long a form is; a body that doesn't say isn't read at all.
  const declared = Number(request.headers.get('content-length') ?? NaN)
  if (!Number.isFinite(declared) || declared > MAX_REQUEST_BYTES) {
    return NextResponse.json(
      { error: 'Soubor je větší než 4 MB — zmenšete ho nebo nahrajte jen stránky s programem.' },
      { status: 413 },
    )
  }
  const form = await request.formData().catch(() => null)
  const municipalityId = String(form?.get('municipalityId') ?? '')
  const file = form?.get('file')
  if (!(file instanceof File))
    return NextResponse.json({ error: 'Vyberte soubor.' }, { status: 400 })
  // The obec's admin imports for the obec, an approved organizer for their organization.
  const owner = await importOwnerFor(payload, user, municipalityId)
  if (!owner) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const paused = await importsPaused(payload)
  if (paused) return paused
  const notSubscribed = await aiImportNotSubscribed(payload, municipalityId)
  if (notSubscribed) return notSubscribed
  if (file.size > IMPORT_LIMITS.fileMaxBytes) {
    return NextResponse.json(
      { error: 'Soubor je větší než 4 MB — zmenšete ho nebo nahrajte jen stránky s programem.' },
      { status: 400 },
    )
  }

  const bytes = Buffer.from(await file.arrayBuffer())
  const mimeType = sniffFileType(bytes)
  if (!isImportFileType(mimeType)) {
    return NextResponse.json(
      { error: 'Nahrát jde PDF nebo obrázek (JPG, PNG, WebP).' },
      { status: 400 },
    )
  }

  const limited = await aiImportRateLimited(user.id, municipalityId)
  if (limited) return limited

  const fileName = (file.name || 'soubor').slice(0, 120)
  const fileKey = importFileKey(fileName)
  try {
    await uploadImportFile(fileKey, bytes, mimeType)
  } catch (error) {
    logger.error('Import file upload failed', {
      event: 'import.file_upload_failed',
      ...serializeError(error),
    })
    return NextResponse.json({ error: 'Soubor se nepodařilo nahrát.' }, { status: 500 })
  }
  const job = await enqueueImportEvents({
    kind: 'file',
    municipalityId: Number(municipalityId),
    requestedBy: user.id,
    organizationId: owner.organization,
    fileKey,
    fileName,
    mimeType,
  })
  return NextResponse.json({ queued: true, jobId: job?.id ?? null })
}
