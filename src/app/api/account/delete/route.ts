import { NextResponse } from 'next/server'
import { z } from 'zod'
import { parseJsonBody } from '@/lib/api/body'
import { getPayload } from 'payload'

import config from '@payload-config'
import {
  deleteAccount,
  findEventsBlockingDeletion,
  findMunicipalitiesSolelyAdministeredBy,
} from '@/collections/shared/anonymizeUser'
import { ACCOUNT_DELETION_CONFIRMATION } from '@/lib/accountDeletion'
import { authUser } from '@/lib/auth/request-user'

/** Longer than the project's default (Vercel → Settings → Functions): Anonymizes an account across every table it touches. */
export const maxDuration = 60

/**
 * What stands between the signed-in user and deleting their account — the events ahead they still
 * run or co-organize, and the obce they're the only admin of. The profile's "Smazat účet" dialog
 * lists them instead of the button.
 *
 * GET /api/account/delete → { blockingEvents: [{ id, title, date_time }], soleAdminOf: [{ id, name }] }
 */
export async function GET(request: Request) {
  const payload = await getPayload({ config })
  const { user } = await authUser(payload, request.headers)
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const [blockingEvents, soleAdminOf] = await Promise.all([
    findEventsBlockingDeletion(payload, user.id),
    findMunicipalitiesSolelyAdministeredBy(payload, user.id),
  ])
  return NextResponse.json({ blockingEvents, soleAdminOf })
}

/**
 * Deletes the signed-in user's own account — anonymizes it, so what they took part in keeps counting
 * in the obec's and the organizers' overviews (shared/anonymizeUser) — and signs them out.
 *
 * POST /api/account/delete  { confirm: "SMAZAT" } → { deleted: true }
 */
export async function POST(request: Request) {
  const payload = await getPayload({ config })
  const { user } = await authUser(payload, request.headers)
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const parsed = await parseJsonBody(request, z.object({ confirm: z.literal(ACCOUNT_DELETION_CONFIRMATION) }), {
    message: `Pro smazání účtu napište „${ACCOUNT_DELETION_CONFIRMATION}“.`,
  })
  if (!parsed.ok) return parsed.response

  const result = await deleteAccount(payload, user, user.id, request)
  if ('error' in result) return NextResponse.json({ error: result.error }, { status: result.status })

  const response = NextResponse.json({ deleted: true })
  response.cookies.delete('payload-token')
  return response
}
