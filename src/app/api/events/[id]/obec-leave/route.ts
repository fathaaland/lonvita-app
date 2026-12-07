import { loadEmailEvent } from '@/lib/email/event'
import { coOrganizerLeftEmail } from '@/lib/email/co-organizing'
import { NextResponse } from 'next/server'
import { APIError, commitTransaction, createLocalReq, getPayload, initTransaction, killTransaction } from 'payload'

import config from '@payload-config'
import { getAdministeredMunicipalityIds } from '@/collections/access/shared'
import { actingNeighbourObec, eventOrganizerIds, obecRole } from '@/collections/Events'
import { municipalityOrganizationIds } from '@/collections/Organizations'
import {
  getEventTeamUserIds,
  getMunicipalityAdminUserIds,
  sendNotificationToMany,
} from '@/collections/shared/notify'
import { lockEventForUpdate, removeObecFromEvent } from '@/collections/shared/removeOrganizer'
import { writeAuditLog } from '@/collections/shared/auditLog'
import { hasEventEnded } from '@/lib/eventEnded'
import { canCancelEvent, EVENT_CANCELLATION_CUTOFF_HOURS } from '@/lib/eventCancellation'
import { relationId } from '@/lib/relations'
import { authUser } from '@/lib/auth/request-user'

/**
 * The obec stops co-organizing an event — its own decision, no consent from the event's creator or
 * the other spolupořadatelé needed. For good: Events resolveOrganizations stamps `obecLeftAt`, and
 * from then on the obec can't be put back on the event (nor invited, CoOrganizingRequests). The
 * organizers go on running it without the obec and hear about it.
 * A neighbouring obec from the mikroregion co-organizing the event (Events neighbourObceOf) steps
 * off the same way, on its own — but not for good: like any organization, it may be invited again.
 *
 * POST /api/events/:id/obec-leave → { left: true }
 */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params
  const payload = await getPayload({ config })
  const { user } = await authUser(payload, request.headers)
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const event = await payload
    .findByID({ collection: 'events', id, depth: 0, overrideAccess: true })
    .catch(() => null)
  if (!event || event.deletedAt || event.status === 'cancelled') {
    return NextResponse.json({ error: 'Akce neexistuje nebo už byla zrušena.' }, { status: 404 })
  }
  const municipalityId = relationId(event.municipality)!
  const req = await createLocalReq({ user }, payload)
  const ownObec = (await getAdministeredMunicipalityIds(payload, user.id)).includes(municipalityId)
  const neighbourId = ownObec ? null : await actingNeighbourObec(req, user, event)
  if (!ownObec && !neighbourId) {
    return NextResponse.json(
      { error: 'Spolupořádání za obec ukončí jen admin obce.' },
      { status: 403 },
    )
  }
  if (hasEventEnded(event.dateTime, event.endDateTime)) {
    return NextResponse.json({ error: 'Akce už proběhla — upravit ji nejde.' }, { status: 409 })
  }
  if (neighbourId) {
    // Like any spolupořadatel, a neighbouring obec leaves no later than the cancellation cut-off.
    if (!canCancelEvent(event.dateTime)) {
      return NextResponse.json(
        { error: `Spolupořádání jde ukončit nejpozději ${EVENT_CANCELLATION_CUTOFF_HOURS} hodiny před začátkem akce.` },
        { status: 409 },
      )
    }
    return leaveAsNeighbour(request, req, event, neighbourId)
  }
  if (!(await obecRole(req, event)).coOrganizes) {
    return NextResponse.json({ error: 'Obec tuhle akci nespolupořádá.' }, { status: 409 })
  }

  const obecOrganizationId = (await municipalityOrganizationIds(req, [municipalityId])).get(
    municipalityId,
  )
  const updated = await inTransaction(req, async () => {
    // The list as it is under the event's lock, not as read above (lockEventForUpdate).
    const current = await lockEventForUpdate(req, event.id)
    return payload.update({
      collection: 'events',
      id: event.id,
      data: {
        coOrganizations: (current.coOrganizations ?? [])
          .map(relationId)
          .filter((o) => o !== obecOrganizationId)
          .map(Number),
      },
      depth: 0,
      user,
      overrideAccess: true,
      // The obec's own decision — announced below, not as "the obec edited your event".
      context: { coOrganizerConsent: true },
      req,
    })
  })
  if (updated instanceof NextResponse) return updated

  const municipality = await payload
    .findByID({ collection: 'municipalities', id: municipalityId, depth: 0, overrideAccess: true })
    .catch(() => null)
  const obec = municipality ? `Obec ${municipality.name}` : 'Obec'
  const link = `/akce/${event.id}`
  const obecAdminIds = (await getMunicipalityAdminUserIds(payload, municipalityId)).map(String)
  const mail = await loadEmailEvent(payload, event)

  await Promise.all([
    sendNotificationToMany(
      payload,
      eventOrganizerIds(updated).filter((uid) => !obecAdminIds.includes(uid)),
      {
        category: 'my_events',
        title: 'Obec akci už nespolupořádá',
        link,
        message: `${obec} ukončila spolupořádání akce „${event.title}“. Akci pořádáte dál bez obce.`,
        email: coOrganizerLeftEmail(obec, mail, event.id),
      },
    ),
    sendNotificationToMany(
      payload,
      obecAdminIds.filter((uid) => uid !== String(user.id)),
      {
        category: 'my_events',
        title: 'Obec akci už nespolupořádá',
        link,
        message: `Spolupořádání akce „${event.title}“ za obec ukončil jiný admin obce. Obec se k akci už vrátit nemůže.`,
      },
    ),
  ])
  writeAuditLog(payload, {
    source: request,
    action: 'events.obec-left',
    actor: user.id,
    targetCollection: 'events',
    targetId: event.id,
    municipality: Number(municipalityId) || null,
    metadata: { organization: obecOrganizationId ?? null },
  })

  return NextResponse.json({ left: true })
}

/** A neighbouring obec steps off the event — the pořadatel and the rest of the team hear it, and so
 * do the obec's other admins. It may be invited again. */
async function leaveAsNeighbour(
  request: Request,
  req: Awaited<ReturnType<typeof createLocalReq>>,
  event: Parameters<typeof removeObecFromEvent>[1] & { title: string },
  neighbourId: string,
) {
  const { payload, user } = req
  const updated = await inTransaction(req, () => removeObecFromEvent(req, event, neighbourId))
  if (updated instanceof NextResponse) return updated
  const municipality = await payload
    .findByID({ collection: 'municipalities', id: neighbourId, depth: 0, overrideAccess: true })
    .catch(() => null)
  const obec = municipality ? `Obec ${municipality.name}` : 'Obec'
  const link = `/akce/${event.id}`
  const obecAdminIds = (await getMunicipalityAdminUserIds(payload, neighbourId)).map(String)
  const mail = await loadEmailEvent(payload, event)

  await Promise.all([
    sendNotificationToMany(payload, await getEventTeamUserIds(payload, updated, { exclude: [user!.id, ...obecAdminIds] }), {
      category: 'my_events',
      title: 'Obec akci už nespolupořádá',
      link,
      message: `${obec} ukončila spolupořádání akce „${event.title}“. Akci pořádáte dál bez ní.`,
      email: coOrganizerLeftEmail(obec, mail, event.id),
    }),
    sendNotificationToMany(payload, obecAdminIds.filter((uid) => uid !== String(user!.id)), {
      category: 'my_events',
      title: 'Obec akci už nespolupořádá',
      link,
      message: `Spolupořádání akce „${event.title}“ za obec ukončil jiný admin obce.`,
    }),
  ])
  writeAuditLog(payload, {
    source: request,
    action: 'events.obec-left',
    actor: user!.id,
    targetCollection: 'events',
    targetId: event.id,
    municipality: Number(neighbourId) || null,
    metadata: { neighbour: true },
  })
  return NextResponse.json({ left: true })
}

/** Runs `change` in a transaction of its own on `req`; a refusal from inside it (the event gone,
 * the obec already off it) comes back as a 409 response, anything else is thrown. */
async function inTransaction<T>(
  req: Awaited<ReturnType<typeof createLocalReq>>,
  change: () => Promise<T>,
): Promise<T | NextResponse> {
  const shouldCommit = await initTransaction(req)
  try {
    const result = await change()
    if (shouldCommit) await commitTransaction(req)
    return result
  } catch (error) {
    if (shouldCommit) await killTransaction(req)
    if (error instanceof APIError && error.status < 500) {
      return NextResponse.json({ error: error.message }, { status: 409 })
    }
    throw error
  }
}
