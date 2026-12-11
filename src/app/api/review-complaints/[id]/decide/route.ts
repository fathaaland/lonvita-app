import { loadEmailEvent } from '@/lib/email/event'
import { z } from 'zod'
import { parseJsonBody } from '@/lib/api/body'
import { composeEmail } from '@/lib/email/layout'
import { NextResponse } from 'next/server'
import { commitTransaction, createLocalReq, getPayload, initTransaction, killTransaction } from 'payload'

import config from '@payload-config'
import { sendNotification } from '@/collections/shared/notify'
import { writeAuditLog } from '@/collections/shared/auditLog'
import { canAccessMunicipality } from '@/lib/exports/access'
import { complaintsDecidedByPlatform } from '@/lib/review-complaints'
import { logger, serializeError } from '@/lib/logger'
import { relationId } from '@/lib/relations'
import { authUser } from '@/lib/auth/request-user'

const DECISION_NOTE_MAX_LENGTH = 500

/**
 * The obec decides a complaint about a review (ReviewComplaints) — the platform admin, when the obec
 * is a party to it (complaintsDecidedByPlatform): upholding it removes the review —
 * soft-deleted, in the same transaction that closes the complaint — so every average computed from
 * the reviews drops it; rejecting keeps the review, and it can't be reported again. Whoever
 * complained hears the outcome. The review's author is not told, so the complaint stays discreet.
 * For an admin of the event's obec, or a platform admin.
 *
 * POST /api/review-complaints/:id/decide  { uphold: boolean, note?: string }
 * → { status: 'upheld' | 'rejected' }
 */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params
  const payload = await getPayload({ config })
  const { user } = await authUser(payload, request.headers)
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const parsed = await parseJsonBody(
    request,
    z.object({
      uphold: z.boolean(),
      note: z
        .unknown()
        .transform((note) => (typeof note === 'string' ? note.trim() : ''))
        .refine((note) => note.length <= DECISION_NOTE_MAX_LENGTH, `Zdůvodnění může mít nejvýš ${DECISION_NOTE_MAX_LENGTH} znaků.`),
    }),
    { message: 'Chybí rozhodnutí.' },
  )
  if (!parsed.ok) return parsed.response
  const body = parsed.data
  const { note } = body

  const complaint = await payload
    .findByID({ collection: 'review-complaints', id, depth: 0, overrideAccess: true })
    .catch(() => null)
  if (!complaint) return NextResponse.json({ error: 'Stížnost neexistuje.' }, { status: 404 })

  const municipalityId = relationId(complaint.municipality)
  // The obec doesn't decide a case it's a party to — the platform admin does.
  const byPlatform = (await complaintsDecidedByPlatform(payload, [complaint])).has(String(complaint.id))
  const allowed = byPlatform
    ? user.role === 'admin'
    : Boolean(municipalityId) && (await canAccessMunicipality(payload, user, municipalityId!))
  if (!allowed) {
    return NextResponse.json({ error: 'O téhle stížnosti nerozhodujete.' }, { status: 403 })
  }
  if (complaint.status !== 'pending') {
    return NextResponse.json({ error: 'O stížnosti už bylo rozhodnuto.' }, { status: 409 })
  }

  const status = body.uphold ? 'upheld' : 'rejected'
  const decidedAt = new Date().toISOString()
  const isRating = complaint.reviewType === 'volunteer-rating'
  const reviewId = relationId(isRating ? complaint.volunteerRating : complaint.eventFeedback)

  const req = await createLocalReq({ user }, payload)
  const shouldCommit = await initTransaction(req)
  try {
    if (body.uphold && reviewId) {
      await payload.update({
        collection: isRating ? 'volunteer-ratings' : 'event-feedback',
        id: reviewId,
        data: { deletedAt: decidedAt },
        overrideAccess: true,
        req,
      })
    }
    await payload.update({
      collection: 'review-complaints',
      id: complaint.id,
      data: { status, decidedBy: user.id, decidedAt, decisionNote: note || null },
      overrideAccess: true,
      req,
    })
    if (shouldCommit) await commitTransaction(req)
  } catch (error) {
    if (shouldCommit) await killTransaction(req)
    logger.error('Review complaint decision failed', {
      event: 'review_complaints.decision_failed',
      complaintId: complaint.id,
      ...serializeError(error),
    })
    return NextResponse.json({ error: 'Stížnost se nepodařilo vyřídit.' }, { status: 500 })
  }

  writeAuditLog(payload, {
    source: request,
    action: `review-complaints.${status}`,
    actor: user.id,
    targetCollection: 'review-complaints',
    targetId: complaint.id,
    metadata: { reviewType: complaint.reviewType, reviewId, note: note || null },
  })

  const eventId = relationId(complaint.event)
  const event = eventId
    ? await payload.findByID({ collection: 'events', id: eventId, depth: 0, overrideAccess: true }).catch(() => null)
    : null
  const title = event?.title ?? 'akce'
  const complainantId = relationId(complaint.complainant)!
  const what = isRating ? 'hodnocení z akce' : 'recenzi akce'
  const who = byPlatform
    ? { decided: 'Správce Lonvity', upheld: 'vyhověl', removed: 'odstranil', judged: 'posoudil', kept: 'ponechal', of: 'správce' }
    : { decided: 'Obec', upheld: 'vyhověla', removed: 'odstranila', judged: 'posoudila', kept: 'ponechala', of: 'obce' }
  const reasoning = note ? ` Zdůvodnění ${who.of}: ${note}` : ''
  const mail = await loadEmailEvent(payload, event ?? { title })
  const decider = byPlatform ? 'Správce Lonvity' : `Admin obce${mail.obec ? ` ${mail.obec}` : ''}`
  sendNotification(payload, {
    userId: complainantId,
    category: 'my_requests',
    title: body.uphold ? 'Recenze odstraněna' : 'Stížnost na recenzi zamítnuta',
    link: isRating ? `/dobrovolnik/${complainantId}` : '/organizace',
    message: body.uphold
      ? `${who.decided} vaší stížnosti ${who.upheld} a ${what} „${title}“ ${who.removed}. Hodnocení se přepočítalo.${reasoning}`
      : `${who.decided} ${who.judged} vaši stížnost na ${what} „${title}“ a recenzi ${who.kept}.${reasoning}`,
    email: composeEmail(`Rozhodnutí o nahlášené recenzi: ${title}`, {
      preheader: body.uphold ? 'Recenze byla odstraněna.' : 'Recenze zůstává.',
      footer: { kind: 'settings', obec: mail.obec },
      blocks: [
        body.uphold
          ? `${decider} posoudil vaši stížnost na hodnocení u akce ${title} a recenzi odstranil.`
          : `${decider} posoudil vaši stížnost na hodnocení u akce ${title} a recenzi ponechal. Znovu ji nahlásit nejde.`,
        note ? { facts: [['Zdůvodnění', note]] } : null,
        body.uphold && 'Děkujeme, že nám pomáháte udržet hodnocení férová.',
        event ? { button: ['Zobrazit akci', `/akce/${event.id}`] } : null,
      ],
    }),
  })

  return NextResponse.json({ status })
}
