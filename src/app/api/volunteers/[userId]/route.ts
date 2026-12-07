import { NextResponse } from 'next/server'
import { getPayload } from 'payload'
import type { Payload } from 'payload'

import config from '@payload-config'
import type { VolunteerRating } from '@/payload-types'
import { notDeleted } from '@/collections/shared/softDelete'
import { isUnlimitedCapacity } from '@/lib/capacity'
import { organizesSomewhere, toVolunteerCards, volunteerReachOf } from '@/lib/volunteers/pool'
import {
  complainantContext,
  complaintStatusByReview,
  mayComplainAbout,
  reviewsDecidedByPlatform,
} from '@/lib/review-complaints'
import { relationNumber } from '@/lib/relations'
import { authUser } from '@/lib/auth/request-user'

/**
 * A volunteer's card — what organizers look at before inviting someone, and what the volunteer sees
 * of themselves under "Dobrovolník": who they are, where they help, their ratings from organizers
 * (with comments) and the events they've helped on. Only while they're in the pool: leaving it hides
 * the card (the data stays, for when they come back). The volunteer themselves and anyone who
 * organizes may look.
 *
 * GET /api/volunteers/:userId
 */
export async function GET(request: Request, { params }: { params: Promise<{ userId: string }> }) {
  const payload = await getPayload({ config })
  const { user: viewer } = await authUser(payload, request.headers)
  if (!viewer) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const userId = Number((await params).userId)
  if (!userId) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const isSelf = viewer.id === userId
  if (!isSelf && !(await organizesSomewhere(payload, viewer))) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const profile = (
    await payload.find({
      collection: 'profiles',
      where: { and: [{ user: { equals: userId } }, { isVolunteer: { equals: true } }, notDeleted] },
      depth: 1,
      limit: 1,
      overrideAccess: true,
    })
  ).docs[0]
  if (!profile) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  // Only where the volunteer helps — their obec and its mikroregion (volunteerReachOf).
  if (!isSelf) {
    const reach = await volunteerReachOf(payload, viewer)
    const helpsIn = relationNumber(profile.volunteerMunicipality)
    if (reach && (!helpsIn || !reach.includes(helpsIn))) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }
  }

  const [[card], ratings, registrations] = await Promise.all([
    toVolunteerCards(payload, [profile], viewer),
    payload.find({
      collection: 'volunteer-ratings',
      where: { and: [{ volunteer: { equals: userId } }, notDeleted] },
      sort: '-createdAt',
      depth: 0,
      pagination: false,
      overrideAccess: true,
    }),
    payload.find({
      collection: 'registrations',
      where: {
        and: [
          { user: { equals: userId } },
          { role: { equals: 'volunteer' } },
          { status: { equals: 'approved' } },
          { deletedAt: { exists: false } },
        ],
      },
      depth: 0,
      pagination: false,
      overrideAccess: true,
    }),
  ])

  // Who rated — the organization they run the event as reads better than a person's name, but the
  // name is what we have for everyone; one lookup for all of them.
  const raterIds = [...new Set(ratings.docs.map((r) => relationNumber(r.ratedBy)!))]
  const raters =
    raterIds.length > 0
      ? await payload.find({
          collection: 'profiles',
          where: { user: { in: raterIds } },
          select: { user: true, fullName: true },
          depth: 0,
          pagination: false,
          overrideAccess: true,
        })
      : { docs: [] }
  const raterName = new Map(raters.docs.map((p) => [relationNumber(p.user), p.fullName]))

  const eventIds = registrations.docs.map((r) => relationNumber(r.event)!)
  const events =
    eventIds.length > 0
      ? await payload.find({
          collection: 'events',
          where: { and: [{ id: { in: eventIds } }, { status: { not_equals: 'cancelled' } }, notDeleted] },
          select: { title: true, dateTime: true, locationText: true, capacity: true },
          sort: '-dateTime',
          depth: 0,
          pagination: false,
          overrideAccess: true,
        })
      : { docs: [] }
  const attendedEventIds = new Set(
    registrations.docs.filter((r) => r.attendanceStatus === 'attended').map((r) => relationNumber(r.event)),
  )
  const now = Date.now()

  // Only the volunteer themselves may report a rating to the obec — so only they learn where each
  // complaint stands.
  const complaints = isSelf
    ? await reviewComplaintsFor(payload, viewer, ratings.docs)
    : new Map<string, { status: 'pending' | 'rejected' | null; canComplain: boolean; byPlatform: boolean }>()

  return NextResponse.json({
    volunteer: card,
    is_self: isSelf,
    ratings: ratings.docs.map((r) => ({
      id: String(r.id),
      rating: r.rating,
      comment: r.comment ?? null,
      event_id: String(relationNumber(r.event)),
      event_title: r.eventTitle,
      rated_by_name: raterName.get(relationNumber(r.ratedBy)) ?? 'Pořadatel',
      created_at: r.createdAt,
      complaint_status: complaints.get(String(r.id))?.status ?? null,
      can_complain: complaints.get(String(r.id))?.canComplain ?? false,
      decided_by_platform: complaints.get(String(r.id))?.byPlatform ?? false,
    })),
    events: events.docs.map((e) => ({
      id: String(e.id),
      title: e.title,
      date_time: e.dateTime,
      location_text: e.locationText ?? null,
      upcoming: new Date(e.dateTime).getTime() > now,
      // An event with unlimited capacity keeps no attendance — being on it as a volunteer is it.
      attended: attendedEventIds.has(e.id) || isUnlimitedCapacity(e.capacity),
    })),
  })
}

/** Per rating: where the volunteer's complaint about it stands, and whether they may file one. */
async function reviewComplaintsFor(
  payload: Payload,
  viewer: { id: number; role?: string | null },
  ratings: VolunteerRating[],
): Promise<Map<string, { status: 'pending' | 'rejected' | null; canComplain: boolean; byPlatform: boolean }>> {
  const result = new Map<string, { status: 'pending' | 'rejected' | null; canComplain: boolean; byPlatform: boolean }>()
  if (ratings.length === 0) return result
  const [statuses, ctx, events] = await Promise.all([
    complaintStatusByReview(payload, 'volunteer-rating', ratings.map((r) => r.id)),
    complainantContext(payload, viewer),
    payload.find({
      collection: 'events',
      where: { id: { in: [...new Set(ratings.map((r) => relationNumber(r.event)!))] } },
      depth: 0,
      pagination: false,
      overrideAccess: true,
    }),
  ])
  const eventById = new Map(events.docs.map((e) => [e.id, e]))
  const byPlatform = await reviewsDecidedByPlatform(
    payload,
    ratings.flatMap((r) => {
      const event = eventById.get(relationNumber(r.event)!)
      return event ? [{ id: r.id, event }] : []
    }),
    viewer.id,
  )
  for (const r of ratings) {
    const status = statuses.get(String(r.id)) ?? null
    const event = eventById.get(relationNumber(r.event)!)
    const canComplain =
      status === null &&
      event !== undefined &&
      mayComplainAbout({ type: 'volunteer-rating', event, volunteerId: String(relationNumber(r.volunteer)) }, ctx)
    result.set(String(r.id), { status, canComplain, byPlatform: byPlatform.has(String(r.id)) })
  }
  return result
}
