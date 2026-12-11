import { NextResponse } from 'next/server'
import { z } from 'zod'
import { parseJsonBody, positiveId } from '@/lib/api/body'
import { getPayload } from 'payload'

import config from '@payload-config'
import { getAdministeredMunicipalityIds } from '@/collections/access/shared'
import { notDeleted } from '@/collections/shared/softDelete'
import { sendNotification } from '@/collections/shared/notify'
import { helpingOnEvents, organizesSomewhere, toVolunteerCards, volunteerReachOf } from '@/lib/volunteers/pool'
import { authUser } from '@/lib/auth/request-user'

/**
 * The volunteer pool, listed for everyone who organizes anywhere — the volunteers who help in the
 * obce they organize in or those obce's mikroregions (volunteerReachOf; a platform admin all): each volunteer with where they help (the volunteer map), their
 * average rating from organizers, and their contact only on the channels they allowed. The volunteer
 * fields on Profiles can't be read over REST by anyone but the volunteer (see
 * `canReadVolunteerFields`), so this endpoint is how the dashboards see the pool.
 */
export async function GET(request: Request) {
  const payload = await getPayload({ config })
  const { user: actor } = await authUser(payload, request.headers)
  if (!actor) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if (!(await organizesSomewhere(payload, actor))) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const reach = await volunteerReachOf(payload, actor)
  const profiles = await payload.find({
    collection: 'profiles',
    where: {
      and: [
        { isVolunteer: { equals: true } },
        notDeleted,
        ...(reach ? [{ volunteerMunicipality: { in: reach } }] : []),
      ],
    },
    sort: '-volunteerSince',
    pagination: false,
    depth: 1,
    overrideAccess: true,
  })

  return NextResponse.json({ docs: await toVolunteerCards(payload, profiles.docs, actor) })
}

/**
 * Takes someone off the pool — a platform admin anyone, an obec admin people who help in their obec
 * (misuse, someone who asked by phone) as long as they have no role on any event (helpingOnEvents).
 * Nobody is put into the pool but by themselves: joining is
 * the volunteer's own consent, so this endpoint only ever removes.
 */
export async function POST(request: Request) {
  const payload = await getPayload({ config })
  const { user: actor } = await authUser(payload, request.headers)
  if (!actor) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const parsed = await parseJsonBody(
    request,
    z.object({
      userId: positiveId('Chybí uživatel.'),
      isVolunteer: z.unknown().refine((value) => value === false, 'Do poolu se dobrovolník přihlašuje sám.'),
    }),
    { message: 'Chybí uživatel.' },
  )
  if (!parsed.ok) return parsed.response
  const { userId } = parsed.data

  const profile = (
    await payload.find({
      collection: 'profiles',
      where: { user: { equals: userId } },
      limit: 1,
      depth: 0,
      overrideAccess: true,
    })
  ).docs[0]
  if (!profile) {
    return NextResponse.json({ error: 'Profil nebyl nalezen.' }, { status: 404 })
  }

  // An obec's admin takes off people who help in their obec.
  if (actor.role !== 'admin') {
    const place = profile.volunteerMunicipality
    const municipalityId = typeof place === 'object' ? place?.id : place
    const administeredIds = await getAdministeredMunicipalityIds(payload, actor.id)
    if (municipalityId == null || !administeredIds.includes(String(municipalityId))) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }
    // Someone helping on an event is its creator's to decide about — not the obec's.
    if ((await helpingOnEvents(payload, [userId])).size > 0) {
      return NextResponse.json(
        { error: 'Dobrovolník teď pomáhá na akci — z poolu ho obec odebrat nemůže.' },
        { status: 409 },
      )
    }
  }

  const updated = await payload.update({
    collection: 'profiles',
    id: profile.id,
    data: { isVolunteer: false },
    overrideAccess: true,
  })

  // Otherwise they'd simply stop being asked, and never know why.
  await sendNotification(payload, {
    userId,
    category: 'volunteering',
    title: 'Už nejste v poolu dobrovolníků',
    message:
      'Správce vás odebral z poolu dobrovolníků, pořadatelé vás teď nemohou oslovit. Jestli jde o omyl, ozvěte se své obci — znovu se můžete přihlásit v profilu.',
    link: '/profil',
    email: {
      subject: 'Už nejste v poolu dobrovolníků',
      body: '<p>Správce vás odebral z poolu dobrovolníků, pořadatelé vás teď nemohou oslovit.</p><p>Jestli jde o omyl, ozvěte se své obci — znovu se můžete přihlásit v profilu.</p>',
    },
  })

  return NextResponse.json({ id: updated.id })
}
