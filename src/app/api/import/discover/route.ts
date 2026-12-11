import { z } from 'zod'
import { NextResponse } from 'next/server'
import { getPayload } from 'payload'

import config from '@payload-config'
import { importOwnerFor } from '@/collections/access/import'
import { parseJsonBody } from '@/lib/api/body'
import { authUser } from '@/lib/auth/request-user'
import { discoverSourcesFor } from '@/lib/import/discover-run'
import { ImportFetchError } from '@/lib/import/fetch'
import { importsPaused } from '@/lib/import/routes'
import { logger, serializeError } from '@/lib/logger'
import { consumeRateLimit } from '@/lib/security/rate-limit'

/** Discoveries per admin or organizer — each a handful of requests to someone else's web. */
const DISCOVER_LIMIT = { max: 20, windowSeconds: 60 * 60 }

/**
 * Where on a web its events are, for an address the obec's admin (or its organizer) is about to add as
 * a source (lib/import/discover): up to three addresses, each said to be free or to draw on the obec's
 * reads. Nothing is read for events and nothing is added — the admin picks one and adds it.
 *
 * POST /api/import/discover  { municipalityId, url } → { candidates: DiscoveredSource[] }
 */
export async function POST(request: Request) {
  const payload = await getPayload({ config })
  const { user } = await authUser(payload, request.headers)
  if (!user) return NextResponse.json({ error: 'Nejste přihlášeni.' }, { status: 401 })

  const parsed = await parseJsonBody(
    request,
    z.object({
      municipalityId: z.union([z.string(), z.number()]),
      url: z.string().trim().min(1).max(2000),
    }),
    { message: 'Zadejte adresu webu.' },
  )
  if (!parsed.ok) return parsed.response
  const municipalityId = String(parsed.data.municipalityId)

  const owner = await importOwnerFor(payload, user, municipalityId)
  if (!owner) return NextResponse.json({ error: 'Zdroje akcí tu hledá admin obce nebo její organizátor.' }, { status: 403 })
  const paused = await importsPaused(payload)
  if (paused) return paused
  const limit = await consumeRateLimit({ namespace: 'import-discover', identifier: String(user.id), ...DISCOVER_LIMIT })
  if (!limit.allowed) {
    return NextResponse.json(
      { error: 'Hledání kalendáře bylo za poslední hodinu moc — zkuste to prosím později.', code: 'rate_limited' },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfter) } },
    )
  }

  try {
    const candidates = await discoverSourcesFor(payload, parsed.data.url, {
      municipalityId: Number(municipalityId),
      organizationId: owner.organization,
      userId: Number(user.id),
    })
    return NextResponse.json({ candidates })
  } catch (error) {
    if (error instanceof ImportFetchError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 400 })
    }
    logger.error('Import source discovery failed', { event: 'import.discover_failed', ...serializeError(error) })
    return NextResponse.json({ error: 'Kalendář se nepodařilo vyhledat.' }, { status: 500 })
  }
}
