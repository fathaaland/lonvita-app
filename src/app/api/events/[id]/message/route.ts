import { NextResponse } from 'next/server'
import { z } from 'zod'
import { parseJsonBody } from '@/lib/api/body'
import { idempotent } from '@/lib/idempotency'
import { getPayload } from 'payload'

import { inBrackets, loadEmailEvent } from '@/lib/email/event'
import { composeEmail } from '@/lib/email/layout'
import config from '@payload-config'
import { getAdministeredMunicipalityIds } from '@/collections/access/shared'
import { eventOrganizerIds } from '@/collections/Events'
import { getEventTeamUserIds, sendNotificationToMany } from '@/collections/shared/notify'
import { hasEventEnded } from '@/lib/eventEnded'
import { EVENT_MESSAGE_MAX_LENGTH } from '@/lib/eventMessage'
import { logger } from '@/lib/logger'
import { emailUsageOfEvent } from '@/lib/usage/email-usage'
import { correlationIdFromHeaders } from '@/lib/logger/correlation'
import { consumeRateLimit } from '@/lib/security/rate-limit'
import { relationKey } from '@/lib/relations'
import { authUser } from '@/lib/auth/request-user'

/** Every message is a notification and an e-mail to everyone signed up — a few per hour is plenty for
 * "sraz se přesouvá", and stops a slip of the finger (or anything worse) from mailing the same people
 * over and over. */
const MESSAGE_RATE_LIMIT = { max: 3, windowSeconds: 60 * 60 }

/**
 * A message from the people running the event to everyone signed up for it (pending and approved,
 * volunteers included) — in the app and by e-mail (SMS go out only when an event is cancelled). The
 * one way to reach them once sign-up
 * has closed: in the last REGISTRATION_CUTOFF_HOURS the list is frozen and the event can't be
 * cancelled any more, but the meeting point can still move or the weather turn. Until it's over.
 *
 * POST /api/events/:id/message  { message } → { recipients }
 */
export const POST = idempotent(async (request: Request, context: { params: Promise<{ id: string }> }) => {
  const { id } = await context.params
  const payload = await getPayload({ config })
  const { user } = await authUser(payload, request.headers)
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const parsed = await parseJsonBody(
    request,
    z.object({
      message: z
        .string()
        .trim()
        .min(1, 'Napište, co chcete přihlášeným vzkázat.')
        .max(EVENT_MESSAGE_MAX_LENGTH, `Zpráva může mít nejvýš ${EVENT_MESSAGE_MAX_LENGTH} znaků.`),
    }),
    { message: 'Napište, co chcete přihlášeným vzkázat.' },
  )
  if (!parsed.ok) return parsed.response
  const { message } = parsed.data

  const event = await payload.findByID({ collection: 'events', id, depth: 0, overrideAccess: true }).catch(() => null)
  if (!event || event.deletedAt || event.status === 'cancelled') {
    return NextResponse.json({ error: 'Akce neexistuje nebo už byla zrušena.' }, { status: 404 })
  }

  // The event's team: its organizers, the admins of its obec (who oversee every event there), a
  // platform admin. The same people who manage its registrations.
  const runsIt =
    user.role === 'admin' ||
    eventOrganizerIds(event).includes(String(user.id)) ||
    (await getAdministeredMunicipalityIds(payload, user.id)).includes(relationKey(event.municipality))
  if (!runsIt) return NextResponse.json({ error: 'Přihlášeným píše jen ten, kdo akci pořádá.' }, { status: 403 })

  if (hasEventEnded(event.dateTime, event.endDateTime)) {
    return NextResponse.json({ error: 'Akce už proběhla.' }, { status: 409 })
  }

  const limit = await consumeRateLimit({
    namespace: `event-message:${event.id}`,
    identifier: String(user.id),
    ...MESSAGE_RATE_LIMIT,
  })
  if (!limit.allowed) {
    return NextResponse.json(
      { error: 'Přihlášeným jste psali už několikrát za poslední hodinu. Zkuste to prosím později.' },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfter) } },
    )
  }

  const registrations = await payload.find({
    collection: 'registrations',
    where: {
      and: [{ event: { equals: event.id } }, { status: { in: ['pending', 'approved'] } }, { deletedAt: { exists: false } }],
    },
    select: { user: true },
    depth: 0,
    pagination: false,
    overrideAccess: true,
  })
  const team = new Set(await getEventTeamUserIds(payload, event))
  const recipients = [...new Set(registrations.docs.map((r) => relationKey(r.user)))].filter((uid) => !team.has(uid))

  const title = `Zpráva od pořadatele: ${event.title}`
  const mail = await loadEmailEvent(payload, event)
  const announcementId = `event-message-${event.id}-${Date.now()}`
  await sendNotificationToMany(
    payload,
    recipients,
    {
      category: 'organizer_message',
      title,
      message,
      about: [user.id],
      link: `/akce/${event.id}`,
      emailUsage: emailUsageOfEvent(event, 'message'),
      email: composeEmail(title, {
        preheader: message.slice(0, 90),
        footer: { kind: 'critical' },
        blocks: [
          `pořadatel akce ${event.title}${inBrackets(mail.date, mail.time)} posílá zprávu všem přihlášeným:`,
          { quote: message },
          'Na tento e-mail prosím neodpovídejte, pořadateli by se odpověď nedoručila. Kontakt na něj najdete v detailu akce.',
          { button: ['Zobrazit akci', `/akce/${event.id}`] },
        ],
      }),
      critical: true,
    },
    { jobIdPrefix: announcementId },
  )

  logger.info('Event message sent', {
    event: 'events.message_sent',
    eventId: event.id,
    userId: user.id,
    recipients: recipients.length,
    correlationId: correlationIdFromHeaders(request.headers),
  })
  return NextResponse.json({ recipients: recipients.length })
})
