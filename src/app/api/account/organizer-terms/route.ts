import { NextResponse } from 'next/server'
import { getPayload } from 'payload'
import { z } from 'zod'

import { parseJsonBody } from '@/lib/api/body'
import { authUser } from '@/lib/auth/request-user'
import { isAdult } from '@/lib/date'
import { ADULTS_ONLY_MESSAGE, hasOrganizerAcceptance, recordOrganizerAcceptance } from '@/lib/legal-acceptance'
import config from '@payload-config'

/** GET /api/account/organizer-terms → { accepted } — for the signed-in user. */
export async function GET(request: Request) {
  const payload = await getPayload({ config })
  const { user } = await authUser(payload, request.headers)
  if (!user) return NextResponse.json({ error: 'Nejste přihlášeni.' }, { status: 401 })
  return NextResponse.json({ accepted: await hasOrganizerAcceptance(payload, user.id) })
}

/**
 * The signed-in user accepts what goes with organizing (lib/legal-acceptance) and hears back by
 * e-mail, with the accepted texts attached.
 *
 * POST /api/account/organizer-terms { accept: true, adult: true } → { accepted: true }
 */
export async function POST(request: Request) {
  const payload = await getPayload({ config })
  const { user } = await authUser(payload, request.headers)
  if (!user) return NextResponse.json({ error: 'Nejste přihlášeni.' }, { status: 401 })

  const parsed = await parseJsonBody(request, z.object({ accept: z.literal(true), adult: z.literal(true) }), {
    message: 'Potvrďte prosím podmínky i to, že je vám alespoň 18 let.',
  })
  if (!parsed.ok) return parsed.response

  const { docs } = await payload.find({
    collection: 'profiles',
    where: { user: { equals: user.id } },
    select: { dateOfBirth: true },
    depth: 0,
    limit: 1,
    overrideAccess: true,
  })
  const born = docs[0]?.dateOfBirth
  if (born && !isAdult(born)) return NextResponse.json({ error: ADULTS_ONLY_MESSAGE }, { status: 400 })

  await recordOrganizerAcceptance(payload, user)
  return NextResponse.json({ accepted: true })
}
