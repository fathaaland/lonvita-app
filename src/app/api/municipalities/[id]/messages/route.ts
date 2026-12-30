import { NextResponse } from 'next/server'
import { getPayload } from 'payload'
import { z } from 'zod'

import { getAdministeredMunicipalityIds } from '@/collections/access/shared'
import { parseJsonBody } from '@/lib/api/body'
import { authUser } from '@/lib/auth/request-user'
import { isReadOnly, writeRefusedMessage } from '@/lib/billing/status'
import { canAccessMunicipality } from '@/lib/exports/access'
import { idempotent } from '@/lib/idempotency'
import { RESIDENT_MESSAGE_MAX_LENGTH, RESIDENT_MESSAGE_TITLE_MAX_LENGTH } from '@/lib/residents/limits'
import { countResidents, createResidentMessage, residentMessagesLeft } from '@/lib/residents/message'
import config from '@payload-config'

type Context = { params: Promise<{ id: string }> }

/**
 * What the obec has written to its residents, how many would get the next one, and how many it may
 * still send today. For the obec's admins and the platform's.
 *
 * GET /api/municipalities/:id/messages → { residents, left, messages }
 */
export async function GET(request: Request, context: Context) {
  const { id } = await context.params
  const payload = await getPayload({ config })
  const { user } = await authUser(payload, request.headers)
  if (!user) return NextResponse.json({ error: 'Nejste přihlášeni.' }, { status: 401 })
  if (!/^\d+$/.test(id) || !(await canAccessMunicipality(payload, user, id))) {
    return NextResponse.json({ error: 'Zprávy obce vidí jen její admin.' }, { status: 403 })
  }
  const [residents, left, messages] = await Promise.all([
    countResidents(payload, Number(id)),
    residentMessagesLeft(payload, Number(id)),
    payload.find({
      collection: 'resident-messages',
      where: { municipality: { equals: id } },
      sort: '-createdAt',
      limit: 20,
      depth: 0,
      overrideAccess: true,
    }),
  ])
  return NextResponse.json({
    residents,
    left,
    messages: messages.docs.map((m) => ({
      id: String(m.id),
      title: m.title,
      message: m.message,
      createdAt: m.createdAt,
      sentAt: m.sentAt ?? null,
      recipients: m.recipients ?? null,
    })),
  })
}

/**
 * The obec writes to all its residents — in the app and by e-mail (lib/residents/message). Only its
 * own admin speaks for it, not the platform's.
 *
 * POST /api/municipalities/:id/messages { title, message } → { id }
 */
export const POST = idempotent(async (request: Request, context: Context) => {
  const { id } = await context.params
  const payload = await getPayload({ config })
  const { user } = await authUser(payload, request.headers)
  if (!user) return NextResponse.json({ error: 'Nejste přihlášeni.' }, { status: 401 })
  if (!/^\d+$/.test(id) || !(await getAdministeredMunicipalityIds(payload, user.id)).includes(id)) {
    return NextResponse.json({ error: 'Obyvatelům píše jen admin obce.' }, { status: 403 })
  }

  const parsed = await parseJsonBody(
    request,
    z.object({
      title: z
        .string()
        .trim()
        .min(1, 'Napište předmět zprávy.')
        .max(RESIDENT_MESSAGE_TITLE_MAX_LENGTH, `Předmět může mít nejvýš ${RESIDENT_MESSAGE_TITLE_MAX_LENGTH} znaků.`),
      message: z
        .string()
        .trim()
        .min(1, 'Napište, co chcete obyvatelům vzkázat.')
        .max(RESIDENT_MESSAGE_MAX_LENGTH, `Zpráva může mít nejvýš ${RESIDENT_MESSAGE_MAX_LENGTH} znaků.`),
    }),
    { message: 'Napište předmět i text zprávy.' },
  )
  if (!parsed.ok) return parsed.response

  const municipalityId = Number(id)
  const obec = await payload.findByID({
    collection: 'municipalities',
    id: municipalityId,
    select: { billingStatus: true },
    depth: 0,
    overrideAccess: true,
  })
  if (isReadOnly(obec.billingStatus)) {
    return NextResponse.json({ error: writeRefusedMessage(obec.billingStatus) }, { status: 403 })
  }
  if ((await residentMessagesLeft(payload, municipalityId)) === 0) {
    return NextResponse.json(
      { error: 'Dnes už obec obyvatelům psala několikrát. Další zprávu pošlete prosím později.' },
      { status: 429 },
    )
  }
  if ((await countResidents(payload, municipalityId)) === 0) {
    return NextResponse.json({ error: 'Obec zatím v Lonvitě nemá žádné obyvatele.' }, { status: 409 })
  }

  const row = await createResidentMessage(payload, { municipalityId, sentBy: user.id, ...parsed.data })
  return NextResponse.json({ id: String(row.id) }, { status: 201 })
})
