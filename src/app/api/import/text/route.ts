import { createHash } from 'node:crypto'
import { z } from 'zod'
import { parseJsonBody } from '@/lib/api/body'
import { NextResponse } from 'next/server'
import { withIdempotency } from '@/lib/idempotency'
import { getPayload } from 'payload'

import config from '@payload-config'
import { IMPORT_LIMITS } from '@/lib/import/contracts'
import { importOwnerFor } from '@/collections/access/import'
import { aiImportNotSubscribed, aiImportRateLimited, importsPaused } from '@/lib/import/routes'
import { enqueueImportEvents } from '@/lib/queue/queues'
import { authUser } from '@/lib/auth/request-user'

const MIN_TEXT_LENGTH = 20

/**
 * A program pasted by the obec's admin or one of its organizers — copied from an e-mail, a Facebook page, anywhere the worker
 * can't go itself. Read by the worker; whoever sent it is notified once its events wait in their Import.
 *
 * POST /api/import/text  { municipalityId, text } → { queued: true, jobId }
 * (`jobId`: its ImportRuns record shows how it went — the panel watches it)
 */
export async function POST(request: Request) {
  return withIdempotency(request, () => queueText(request))
}

async function queueText(request: Request) {
  const payload = await getPayload({ config })
  const { user } = await authUser(payload, request.headers)
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const parsed = await parseJsonBody(
    request,
    z.object({ municipalityId: z.union([z.string(), z.number()]).catch(''), text: z.string().catch('') }),
    // The text's own limit is checked below, with its message; this only bounds the bytes (UTF-8).
    { message: 'Vložte text programu s akcemi.', maxBytes: IMPORT_LIMITS.textMaxChars * 4 + 4096 },
  )
  if (!parsed.ok) return parsed.response
  const municipalityId = String(parsed.data.municipalityId)
  const text = parsed.data.text.trim()
  if (text.length < MIN_TEXT_LENGTH)
    return NextResponse.json({ error: 'Vložte text programu s akcemi.' }, { status: 400 })
  if (text.length > IMPORT_LIMITS.textMaxChars) {
    return NextResponse.json(
      {
        error: `Text může mít nejvýš ${IMPORT_LIMITS.textMaxChars.toLocaleString('cs-CZ')} znaků.`,
      },
      { status: 400 },
    )
  }
  // The obec's admin imports for the obec, an approved organizer for their organization.
  const owner = await importOwnerFor(payload, user, municipalityId)
  if (!owner) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const paused = await importsPaused(payload)
  if (paused) return paused
  const notSubscribed = await aiImportNotSubscribed(payload, municipalityId)
  if (notSubscribed) return notSubscribed

  const limited = await aiImportRateLimited(user.id, municipalityId)
  if (limited) return limited

  const job = await enqueueImportEvents(
    {
      kind: 'text',
      municipalityId: Number(municipalityId),
      requestedBy: user.id,
      organizationId: owner.organization,
      text,
    },
    // "Načíst" clicked twice with the same text is one read (and one AI bill).
    {
      deduplication: {
        id: `import-text-${user.id}-${createHash('sha256').update(text).digest('hex').slice(0, 16)}`,
        ttl: 60_000,
      },
    },
  )
  return NextResponse.json({ queued: true, jobId: job?.id ?? null })
}
