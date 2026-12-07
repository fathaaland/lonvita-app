import type {
  Access,
  CollectionAfterChangeHook,
  CollectionBeforeChangeHook,
  CollectionBeforeOperationHook,
  CollectionConfig,
  FieldAccess,
  PayloadRequest,
  Where,
} from 'payload'
import { APIError, commitTransaction, createLocalReq, initTransaction, killTransaction, NotFound } from 'payload'

import { isUnlimitedCapacity } from '@/lib/capacity'
import { hasEventEnded } from '@/lib/eventEnded'
import { isRegistrationOpen, REGISTRATION_CUTOFF_HOURS } from '@/lib/registrationCutoff'
import { formatRestrictedUntil, RELIABILITY_WINDOW_MONTHS } from '@/lib/reliability'
import { describeUser, getEventTeamUserIds, sendNotification, sendNotificationToMany } from './shared/notify'
import { reliabilityOf } from './shared/reliability'
import { cancelParticipantReminder, scheduleFeedbackRequest, scheduleParticipantReminder } from './shared/reminders'

import { getAdministeredMunicipalityIds, isPlatformOrMunicipalityAdmin, perRequest } from './access/shared'
import { eventCreatorUserIds, isEventCreator } from './Events'
import { addToRegistrationDigest, digestDetails, digestEmail } from '@/lib/notifications/registration-digest'
import { composeEmail } from '@/lib/email/layout'
import { eventBox, inBrackets, loadEmailEvent } from '@/lib/email/event'
import { municipalityOrganizationIds } from './Organizations'
import { deletedAtField } from './shared/softDelete'
import { writeAuditLog } from './shared/auditLog'
import { requiredRelationNumber } from '@/lib/relations'
import { afterCommit, deferredUntilCommit } from '@/lib/after-commit'
import { lockRow, lockRowOrRefuse } from '@/lib/db-lock'
import { readOperationalSwitches } from '@/lib/operational-switches'
import { allForReq } from '@/lib/db-parallel'

/** Who takes up the event's places: participants. A volunteer helping run it (an accepted
 * VolunteerInvitation) never uses up a participant's spot. */
export const PARTICIPANTS_ONLY: Where = { role: { not_equals: 'volunteer' } }

const REGISTRATION_STATUS_SUBJECT: Record<string, string> = {
  approved: 'Vaše přihláška byla schválena',
  rejected: 'Vaše přihláška byla zamítnuta',
}

/** Brief §8 live "Přihlásit se"/"Akce je plná" button — publish the event's new approved
 * count whenever a change could have added or removed someone from that count (a fresh
 * approval, or an existing approved registration being cancelled/rejected). Any other status
 * transition (pending -> rejected, cancelled -> pending, etc.) never touched the approved
 * count, so skip the publish rather than send a no-op update to every open detail page.
 *
 * US-P-08: the same count also drives the event's own `status` — flipped to 'full' once
 * approved registrations reach capacity, and back to 'active' once they drop below it again.
 * Never overwrites 'cancelled' or 'finished', which are terminal/time-driven, not capacity-driven. */
const broadcastCapacityChange: CollectionAfterChangeHook = async ({ doc, previousDoc, operation, req }) => {
  // Only approved participants use up places — a volunteer turning participant (leaving the pool)
  // or the other way round (an accepted invitation) moves the count just like an approval does.
  const counts = (reg: { status?: string | null; role?: string | null } | undefined) =>
    reg?.status === 'approved' && reg?.role !== 'volunteer'
  // On create there's no previousDoc, so only a create that lands straight in "approved"
  // (organizer-registers-own-event, or auto-approval mode) can have changed the count.
  const mayHaveChanged = operation === 'create' ? counts(doc) : counts(previousDoc) !== counts(doc)
  if (!mayHaveChanged) return doc

  const eventId = typeof doc.event === 'object' ? doc.event.id : doc.event
  // After the sign-up has committed, not inside it: under a rush on one event every sign-up queues
  // on that event's row lock (beforeValidate), and this recount + status write used to be held
  // under it too — tripling how long each one blocks the next.
  await afterCommit(req, () => syncEventFullStatus(req.payload, eventId))
  return doc
}

/** Flips the event to 'full' / back to 'active' from its approved participants. Its own short
 * transaction holding the event row, counting only once it has it: two sign-ups finishing together
 * would otherwise each count without the other and the later write could leave 'active' on a full
 * event. Never touches 'cancelled' or 'finished'. */
async function syncEventFullStatus(payload: PayloadRequest['payload'], eventId: number | string): Promise<void> {
  const req = await createLocalReq({}, payload)
  const shouldCommit = await initTransaction(req)
  try {
    await lockRow(req, 'events', eventId)
    const result = await payload.count({
      collection: 'registrations',
      where: { and: [{ event: { equals: eventId } }, { status: { equals: 'approved' } }, PARTICIPANTS_ONLY] },
      overrideAccess: true,
      req,
    })
    const event = await payload.findByID({ collection: 'events', id: eventId, depth: 0, overrideAccess: true, req })
    if (event.status === 'active' || event.status === 'full') {
      const nextStatus = result.totalDocs >= event.capacity ? 'full' : 'active'
      if (nextStatus !== event.status) {
        await payload.update({ collection: 'events', id: eventId, data: { status: nextStatus }, overrideAccess: true, req })
      }
    }
    if (shouldCommit) await commitTransaction(req)
  } catch (error) {
    if (shouldCommit) await killTransaction(req)
    payload.logger.error(`Failed to sync the full status of event ${eventId}: ${error}`)
  }
}

const notifyOnRegistrationChange: CollectionAfterChangeHook = async ({
  doc,
  previousDoc,
  operation,
  req,
  context,
}) => {
  // Seeded demo registrations (src/lib/seed/run.ts) mustn't mail anyone or queue reminders; a
  // volunteer's comes from an accepted invitation, which tells everyone itself (VolunteerInvitations).
  // Nor one cancelled because its holder now runs the event (Events releaseOrganizersPlaces).
  if (
    context?.skipNotifications ||
    context?.volunteerInvitation ||
    context?.leavingVolunteerPool ||
    context?.joiningAsOrganizer
  ) {
    return doc
  }
  try {
    const userId = typeof doc.user === 'object' ? doc.user.id : doc.user
    const eventId = typeof doc.event === 'object' ? doc.event.id : doc.event
    const event = await req.payload.findByID({ collection: 'events', id: eventId, depth: 0, overrideAccess: true, req })
    const organizerId = typeof event.organizer === 'object' ? event.organizer.id : event.organizer

    // Brief §7 "Přihlášení na akci → účastník" — confirmation on create, whatever status it
    // landed in (auto-approved, or pending an organizer's review).
    if (operation === 'create') {
      const isSelfOrganizing = String(organizerId) === String(userId)
      if (!isSelfOrganizing) {
        const pending = doc.status === 'pending'
        // Waiting on an event without approval — only ever their no-shows (lib/reliability), said so.
        const held = pending && event.registrationApprovalMode === 'auto' && doc.role !== 'volunteer'
        const { restrictedUntil, noShows } = held
          ? await reliabilityOf(req.payload, userId, { req })
          : { restrictedUntil: null, noShows: 0 }
        const heldReason = restrictedUntil
          ? ` Za posledních ${RELIABILITY_WINDOW_MONTHS} měsíců jste ${noShows}× nedorazil(a) bez omluvy, a tak vám přihlášky do ${formatRestrictedUntil(restrictedUntil)} potvrzuje pořadatel.`
          : ''
        const mail = await loadEmailEvent(req.payload, event, req)
        const footer = { kind: 'settings' as const, obec: mail.obec }
        await sendNotification(req.payload, {
          userId,
          category: 'my_registrations',
          title: pending ? 'Přihláška odeslána' : 'Přihláška potvrzena',
          message: pending
            ? `Vaše přihláška na akci „${event.title}“ čeká na schválení organizátorem.${heldReason}`
            : `Jste přihlášeni na akci „${event.title}“.`,
          link: `/akce/${eventId}`,
          email: pending
            ? composeEmail(`Přihláška čeká na potvrzení: ${event.title}`, {
                preheader: 'Jakmile pořadatel rozhodne, dáme vám vědět.',
                footer,
                blocks: [
                  restrictedUntil
                    ? `vaše přihláška na akci čeká na potvrzení pořadatele, protože jste za posledních ${RELIABILITY_WINDOW_MONTHS} měsíců ${noShows}× nedorazili na akci bez omluvy. Omezení skončí ${formatRestrictedUntil(restrictedUntil)}. Do té doby vaše přihlášky potvrzuje pořadatel i u akcí, kde se jinak nic nepotvrzuje.`
                    : 'vaši přihlášku na akci jsme přijali. Pořadatel přihlášky na tuto akci potvrzuje sám, takže teď čeká na jeho rozhodnutí.',
                  eventBox(mail),
                  'Jakmile pořadatel rozhodne, pošleme vám e-mail. Pokud o účast přestanete mít zájem, přihlášku zrušíte v aplikaci v části Moje akce.',
                  { button: ['Zobrazit přihlášku', `/akce/${eventId}`] },
                ],
              })
            : composeEmail(`Jste přihlášeni: ${event.title}`, {
                preheader: `${mail.date} v ${mail.time}, ${mail.place}`,
                footer,
                blocks: [
                  'vaše přihláška na akci je potvrzená. Těšíme se na vás.',
                  eventBox(mail),
                  'Den před akcí vám pošleme připomínku. Kontakt na pořadatele najdete v detailu akce.',
                  'Pokud nebudete moct přijít, odhlaste se prosím v aplikaci v části Moje akce. Uvolníte místo dalším a odhlášení se vám nepočítá jako absence.',
                  { button: ['Zobrazit akci', `/akce/${eventId}`] },
                ],
              }),
        })

        // Brief §7 "Nové přihlášení na akci → organizátor". One waiting for approval goes to the event's
        // creator alone — only they decide it (guardStatusChange); everyone else running it hears of a
        // confirmed one, with nothing to act on.
        const who = await describeUser(req.payload, userId)
        const awaiting = restrictedUntil
          ? ` Přihláška čeká na vaše schválení — za posledních ${RELIABILITY_WINDOW_MONTHS} měsíců ${noShows}× nedorazil(a) bez omluvy.`
          : pending
            ? ' Přihláška čeká na vaše schválení.'
            : ''
        const recipients = pending
          ? (await eventCreatorUserIds(req, event)).filter((id) => id !== String(userId))
          : await getEventTeamUserIds(req.payload, event, { exclude: [userId] })
        // In-app at once; the e-mail at once too unless this recipient was e-mailed about the event in
        // the last ten minutes — then in the window's digest (lib/notifications/registration-digest),
        // one every ten minutes during a rush, not one per sign-up. Without Redis, at once to everyone.
        await sendNotificationToMany(req.payload, recipients, {
          category: 'my_events',
          title: 'Nová přihláška na akci',
          message: `${who} se přihlásil(a) na vaši akci „${event.title}“.${awaiting}`,
          about: [userId],
          link: `/spravovat/${eventId}`,
        })
        const atOnce =
          (await addToRegistrationDigest(eventId, recipients, {
            registrationId: doc.id,
            who,
            ...(awaiting ? { awaiting } : {}),
          })) ?? recipients
        if (atOnce.length > 0) {
          await sendNotificationToMany(
            req.payload,
            atOnce,
            { category: 'my_events', title: 'Nová přihláška na akci', message: '', email: digestEmail(event.title, [{ registrationId: doc.id, who, awaiting }], await digestDetails(req.payload, event, req)) },
            { inApp: false },
          )
        }
      }
      return doc
    }

    if (operation !== 'update' || doc.status === previousDoc?.status) return doc

    // The organizer took back a rejection (Spravovat "Povolit znovu") — the registration is set
    // aside as cancelled, which no longer blocks signing up. Only the participant hears about it;
    // nobody "cancelled" anything the team needs to know about.
    if (doc.status === 'cancelled' && previousDoc?.status === 'rejected') {
      const again = doc.role === 'volunteer' ? 'znovu nabídnout pomoc' : 'znovu přihlásit'
      await sendNotification(req.payload, {
        userId,
        link: `/akce/${eventId}`,
        category: 'my_registrations',
        title: doc.role === 'volunteer' ? 'Můžete znovu nabídnout pomoc' : 'Můžete se znovu přihlásit',
        message: `Pořadatel akce „${event.title}“ změnil své rozhodnutí — můžete se na ni ${again}.`,
        email: await (async () => {
          const mail = await loadEmailEvent(req.payload, event, req)
          return composeEmail(`Na akci ${event.title} se můžete znovu ${doc.role === 'volunteer' ? 'nabídnout jako dobrovolník' : 'přihlásit'}`, {
            preheader: `Pořadatel vám znovu povolil ${doc.role === 'volunteer' ? 'nabídnout pomoc' : 'přihlášení'}.`,
            footer: { kind: 'settings', obec: mail.obec },
            blocks: [
              `pořadatel akce ${event.title} vám znovu povolil ${doc.role === 'volunteer' ? 'nabídnout pomoc' : 'přihlášení'}. Pokud o akci stále máte zájem, ${doc.role === 'volunteer' ? 'nabídněte pomoc' : 'přihlaste se'} v aplikaci. Místo vám zatím nedržíme, záleží tedy na volné kapacitě.`,
              eventBox(mail),
              { button: [doc.role === 'volunteer' ? 'Nabídnout pomoc' : 'Přihlásit se', `/akce/${eventId}`] },
            ],
          })
        })(),
      })
      return doc
    }

    // Task 9: a cancelled registration tells everyone running the event (pořadatel,
    // spolupořadatelé, the obec when it takes part) who it was — name and e-mail, so they can
    // reach them. Whoever cancelled it isn't told about their own doing. An excuse
    // (guardOwnCancellation) carries the participant's own words.
    if (doc.status === 'cancelled') {
      const recipients = await getEventTeamUserIds(req.payload, event, { exclude: [req.user?.id, userId] })
      // Cancelled because they deleted their account (shared/anonymizeUser) — said without a name.
      if (recipients.length > 0 && context?.accountDeleted) {
        const message = `${doc.role === 'volunteer' ? 'Dobrovolník' : 'Účastník'} si smazal(a) účet — na akci „${event.title}“ nepřijde.`
        const mail = await loadEmailEvent(req.payload, event, req)
        await sendNotificationToMany(req.payload, recipients, {
          category: 'my_events',
          title: 'Přihláška zrušena',
          message,
          link: `/spravovat/${eventId}`,
          email: composeEmail(`Odhlášení z akce ${event.title}`, {
            preheader: 'Místo je volné.',
            footer: { kind: 'settings', obec: mail.obec },
            blocks: [
              `jeden z přihlášených zrušil svůj účet v Lonvitě. Jeho přihláška na akci ${event.title} tím zanikla.`,
              { button: ['Zobrazit přihlášené', `/spravovat/${eventId}`] },
            ],
          }),
        })
        return doc
      }
      if (recipients.length > 0) {
        const volunteer = doc.role === 'volunteer'
        const who = await describeUser(req.payload, userId)
        const excuse = doc.excuseMessage?.trim()
        const base = excuse
          ? volunteer
            ? `Dobrovolník ${who} se omlouvá — na akci „${event.title}“ nepomůže.`
            : `${who} se omlouvá — na akci „${event.title}“ nepřijde.`
          : volunteer
            ? `Dobrovolník ${who} už na akci „${event.title}“ nepomůže — jeho účast byla zrušena.`
            : `${who} už na akci „${event.title}“ nepřijde — přihláška byla zrušena.`
        const message = `${base}${excuse ? ` Omluvenka: „${excuse}“` : ''}`
        await sendNotificationToMany(req.payload, recipients, {
          category: 'my_events',
          title: excuse ? 'Omluvenka z akce' : volunteer ? 'Dobrovolník nepřijde' : 'Přihláška zrušena',
          message,
          about: [userId],
          link: `/spravovat/${eventId}`,
          email: await (async () => {
            const mail = await loadEmailEvent(req.payload, event, req)
            return composeEmail(`Odhlášení z akce ${event.title}`, {
              preheader: `${who} se odhlásil(a). Místo je volné.`,
              footer: { kind: 'settings', obec: mail.obec },
              blocks: [
                `${volunteer ? 'dobrovolník ' : ''}${who} se odhlásil(a) z akce ${event.title}${inBrackets(mail.date)}.`,
                excuse && 'Omluvenka:',
                excuse ? { quote: excuse } : null,
                { button: ['Zobrazit přihlášené', `/spravovat/${eventId}`] },
              ],
            })
          })(),
        })
      }
      return doc
    }

    // Taken back off the event after being approved — "zamítnuta" would read as if they'd never
    // been let in at all.
    if (doc.status === 'rejected' && previousDoc?.status === 'approved') {
      await sendNotification(req.payload, {
        userId,
        link: `/akce/${eventId}`,
        category: 'my_registrations',
        title: 'Pořadatel vás z akce odhlásil',
        message: `Pořadatel vás odhlásil z akce „${event.title}“ — už s vámi na ní nepočítá. Znovu se přihlásit nejde.`,
        email: await (async () => {
          const mail = await loadEmailEvent(req.payload, event, req)
          return composeEmail(`Pořadatel vás odhlásil z akce ${event.title}`, {
            preheader: 'Místo vám na akci už nedržíme.',
            footer: { kind: 'settings', obec: mail.obec },
            blocks: [
              `pořadatel zrušil vaši účast na akci ${event.title}${inBrackets(mail.date, mail.time)}. Místo vám už nedržíme a znovu se na akci přihlásit nejde.`,
              'Pokud jde podle vás o omyl, napište nám na info@lonvita.cz.',
              { button: ['Prohlédnout další akce', '/'] },
            ],
          })
        })(),
      })
      return doc
    }

    if (!REGISTRATION_STATUS_SUBJECT[doc.status]) return doc

    const approved = doc.status === 'approved'
    await sendNotification(req.payload, {
      userId,
      link: `/akce/${eventId}`,
      category: 'my_registrations',
      title: REGISTRATION_STATUS_SUBJECT[doc.status],
      message: approved
        ? `Vaše přihláška na akci „${event.title}“ byla schválena.`
        : `Vaše přihláška na akci „${event.title}“ byla bohužel zamítnuta.`,
      email: await (async () => {
        const mail = await loadEmailEvent(req.payload, event, req)
        const footer = { kind: 'settings' as const, obec: mail.obec }
        return approved
          ? composeEmail(`Pořadatel potvrdil vaši přihlášku: ${event.title}`, {
              preheader: `Těšíme se na vás ${mail.date} v ${mail.time}.`,
              footer,
              blocks: [
                'pořadatel potvrdil vaši přihlášku. Místo na akci máte jisté.',
                eventBox(mail),
                'Den před akcí vám pošleme připomínku. Pokud nebudete moct přijít, odhlaste se prosím v aplikaci v části Moje akce. Uvolníte místo dalším a odhlášení se vám nepočítá jako absence.',
                { button: ['Zobrazit akci', `/akce/${eventId}`] },
              ],
            })
          : composeEmail(`Přihláška na akci ${event.title} nebyla přijata`, {
              preheader: 'Další akce ve vaší obci najdete v aplikaci.',
              footer,
              blocks: [
                `pořadatel akce ${event.title}${inBrackets(mail.date)} vaši přihlášku tentokrát nepřijal.`,
                'Na tuto akci se znovu přihlásit nejde, pokud vám to pořadatel sám znovu nepovolí. Další akce ve vaší obci najdete v aplikaci.',
                { button: ['Prohlédnout akce v obci', '/'] },
              ],
            })
      })(),
    })

    // 24h reminder — scheduled at approval time (brief §A5: "levné a užitečné"), and moved
    // along with the event if it's rescheduled later (see shared/reminders.ts).
    if (approved) {
      await scheduleParticipantReminder(req.payload, doc.id, userId, event)
    }
  } catch (error) {
    req.payload.logger.error(`Failed to notify on registration change: ${error}`)
  }

  return doc
}

/** Approved, then no longer coming (taken off the event, or cancelled themselves) — the 24h
 * reminder scheduled at approval goes too, or they'd still be told to come. */
/** Confirmed attendance changed after the fact (the obec's admin correcting it, canMarkAttendance) —
 * it moves someone's reliability and the obec's figures, so who did it is written down. */
const auditAttendanceCorrection: CollectionAfterChangeHook = async ({ doc, previousDoc, operation, req }) => {
  const before = previousDoc?.attendanceStatus
  if (operation !== 'update' || !req.user || !before || before === 'not_marked' || before === doc.attendanceStatus) {
    return doc
  }
  const event = await req.payload
    .findByID({ collection: 'events', id: requiredRelationNumber(doc.event), depth: 0, overrideAccess: true, req })
    .catch(() => null)
  writeAuditLog(req.payload, {
    source: req,
    action: 'registrations.correct-attendance',
    actor: req.user.id,
    targetCollection: 'registrations',
    targetId: doc.id,
    municipality: event?.municipality == null ? null : requiredRelationNumber(event.municipality),
    metadata: { event: requiredRelationNumber(doc.event), from: before, to: doc.attendanceStatus },
  })
  return doc
}

const dropReminderWhenNoLongerComing: CollectionAfterChangeHook = async ({ doc, previousDoc, operation, req }) => {
  if (operation !== 'update' || previousDoc?.status !== 'approved' || doc.status === 'approved') return doc
  try {
    await cancelParticipantReminder(doc.id)
  } catch (error) {
    req.payload.logger.error(`Failed to drop the reminder for registration ${doc.id}: ${error}`)
  }
  return doc
}

/** US-U-03 — once the organizer marks someone as attended, they're asked to rate the event
 * (delayed until after it ends; see scheduleFeedbackRequest). Only on the transition into
 * "attended", so re-saving an already-marked row doesn't queue anything new. */
const scheduleFeedbackOnAttendance: CollectionAfterChangeHook = async ({ doc, previousDoc, operation, req, context }) => {
  if (context?.skipNotifications) return doc
  if (operation !== 'update' || doc.attendanceStatus !== 'attended' || previousDoc?.attendanceStatus === 'attended') {
    return doc
  }
  const eventId = typeof doc.event === 'object' ? doc.event.id : doc.event
  try {
    const event = await req.payload.findByID({
      collection: 'events',
      id: eventId,
      depth: 0,
      overrideAccess: true,
    })
    await scheduleFeedbackRequest(doc.id, event)
  } catch (error) {
    req.payload.logger.error(`Failed to schedule feedback request for registration ${doc.id}: ${error}`)
  }
  return doc
}

/** An event with unlimited capacity keeps no attendance, so there's no "Přišel/a" to set off the
 * feedback prompt — whoever gets an approved place is asked once the event is over instead. The job
 * re-checks when it fires (still signed up, event not cancelled — mayRateEvent), so a later
 * cancellation needs no clean-up here. */
const scheduleFeedbackOnUnlimitedApproval: CollectionAfterChangeHook = async ({ doc, previousDoc, operation, req, context }) => {
  if (context?.skipNotifications || doc.status !== 'approved') return doc
  if (operation === 'update' && previousDoc?.status === 'approved') return doc
  try {
    const event = await req.payload.findByID({ collection: 'events', id: requiredRelationNumber(doc.event), depth: 0, overrideAccess: true, req })
    if (isUnlimitedCapacity(event.capacity)) await scheduleFeedbackRequest(doc.id, event)
  } catch (error) {
    req.payload.logger.error(`Failed to schedule feedback request for registration ${doc.id}: ${error}`)
  }
  return doc
}

/** Marked "Nedorazil/a" — the participant hears it, kindly, with how to let the organizer know next
 * time. Once that makes NO_SHOW_LIMIT within the window, also that their sign-ups now wait for the
 * organizer, and until when (lib/reliability). Only on the transition into "no_show". */
const notifyOnNoShow: CollectionAfterChangeHook = async ({ doc, previousDoc, operation, req, context }) => {
  if (context?.skipNotifications || operation !== 'update' || doc.role === 'volunteer') return doc
  if (doc.attendanceStatus !== 'no_show' || previousDoc?.attendanceStatus === 'no_show') return doc
  try {
    const userId = requiredRelationNumber(doc.user)
    const eventId = requiredRelationNumber(doc.event)
    const [event, record] = await allForReq(req, [
      () => req.payload.findByID({ collection: 'events', id: eventId, depth: 0, overrideAccess: true, req }),
      () => reliabilityOf(req.payload, userId, { req }),
    ])
    const base =
      `Mrzí nás, že jste na akci „${event.title}“ nedorazil(a). Když příště nebudete moci přijít, odhlaste se ` +
      // `prosím v aplikaci (nejpozději ${REGISTRATION_CUTOFF_HOURS} hodiny předem), nebo dejte vědět pořadateli — ` +
      `prosím v aplikaci, nebo dejte vědět pořadateli — ` +
      `místo pak může dostat někdo jiný.`
    const limit = record.restrictedUntil
      ? ` Za posledních ${RELIABILITY_WINDOW_MONTHS} měsíců jste bez omluvy nedorazil(a) ${record.noShows}×, a tak vám ` +
        `přihlášky do ${formatRestrictedUntil(record.restrictedUntil)} potvrzuje pořadatel — i na akce bez schvalování.`
      : ''
    const title = record.restrictedUntil ? 'Přihlášky vám teď potvrzuje pořadatel' : 'Nedorazil(a) jste na akci'
    await sendNotification(req.payload, {
      userId,
      category: 'my_registrations',
      title,
      message: `${base}${limit}`,
      link: '/profil',
      email: await (async () => {
        const mail = await loadEmailEvent(req.payload, event, req)
        const footer = { kind: 'settings' as const, obec: mail.obec }
        const until = record.restrictedUntil ? formatRestrictedUntil(record.restrictedUntil) : ''
        // From the third no-show on, the one about the limit alone — nobody gets two at once.
        return record.restrictedUntil
          ? composeEmail('Vaše přihlášky teď na čas potvrzuje pořadatel', {
              preheader: `Omezení skončí samo ${until}.`,
              footer,
              blocks: [
                `za posledních ${RELIABILITY_WINDOW_MONTHS} měsíců jste ${record.noShows}× nedorazili na akci, na kterou jste byli přihlášeni, a neomluvili se.`,
                `Na akce se můžete hlásit dál. Do ${until} ale vaše přihlášky počkají na potvrzení pořadatele, i u akcí, kde se jinak nic nepotvrzuje. Potom omezení skončí samo.`,
                'Když nemůžete přijít, stačí se v aplikaci odhlásit. Odhlášení se jako absence nepočítá.',
                { button: ['Moje akce', '/moje-akce'] },
              ],
            })
          : composeEmail(`Na akci ${event.title} jste nedorazili`, {
              preheader: 'Pokud jste na akci byli, pořadatel může docházku opravit.',
              footer,
              blocks: [
                `mrzí nás, že jste na akci ${event.title}${inBrackets(mail.date)} nemohli přijít. Pořadatel vás v docházce označil jako nepřítomné.`,
                'Pokud jste na akci byli, ozvěte se prosím pořadateli, docházku může opravit. Kontakt najdete v detailu akce.',
                `Až příště nebudete moct přijít, odhlaste se prosím předem v aplikaci. Místo dostane někdo další a odhlášení se nepočítá jako absence. Kdo za půl roku třikrát nedorazí bez omluvy, tomu přihlášky na čas potvrzuje pořadatel.`,
                { button: ['Moje akce', '/moje-akce'] },
              ],
            })
      })(),
    })
  } catch (error) {
    req.payload.logger.error(`Failed to notify about a no-show on registration ${doc.id}: ${error}`)
  }
  return doc
}

/** Attendance is the pořadatel's record of who actually came — it gates who may rate the event
 * (EventFeedback), whom the pořadatel may rate as a volunteer, and feeds the obec's analytics. Only
 * the event's creator fills it in (Events isEventCreator: the pořadatel who founded it, or the obec's
 * admins when the obec runs it) — not its spolupořadatelé, not the obec when it co-organizes — so
 * there's one party answerable for it. Collection-level update access also lets
 * a participant update their own registration (to cancel it), so without this they could PATCH
 * themselves to "attended". An event with unlimited capacity keeps no attendance at all — nobody's
 * counted at the door; its volunteers are rated without it (VolunteerRatings). A participant's
 * confirmed attendance the obec's admin may correct, though — a wrong "Nedorazil/a" would follow them
 * around (lib/reliability). Looked up once per request, not once per attendance field. */
const canMarkAttendance: FieldAccess = async ({ req, doc }) => {
  if (!req.user) return false
  if (!doc?.event) return req.user.role === 'admin'
  const rights = await attendanceRights(req, requiredRelationNumber(doc.event))
  return rights.mark || (rights.correct && doc.role !== 'volunteer' && isMarked(doc.attendanceStatus))
}

type AttendanceRights = { mark: boolean; correct: boolean }

/** `mark` — the event's creator (isEventCreator, a platform admin included) fills attendance in;
 * `correct` — an admin of the event's obec may change a participant's once it's confirmed. */
async function attendanceRights(req: PayloadRequest, eventId: number | string): Promise<AttendanceRights> {
  const cacheKey = `attendanceRights:${eventId}`
  if (req.context[cacheKey]) return req.context[cacheKey] as AttendanceRights

  const event = await req.payload
    .findByID({ collection: 'events', id: eventId, depth: 0, overrideAccess: true, req })
    .catch(() => null)
  const rights: AttendanceRights = { mark: false, correct: false }
  if (event && !isUnlimitedCapacity(event.capacity)) {
    rights.mark = await isEventCreator(req, req.user!, event)
    rights.correct = (await getAdministeredMunicipalityIds(req.payload, req.user!.id, req)).includes(
      String(requiredRelationNumber(event.municipality)),
    )
  }
  req.context[cacheKey] = rights
  return rights
}

const isMarked = (status: unknown) => typeof status === 'string' && status !== 'not_marked'

/**
 * Every rule on moving a registration (guardStatusChange, guardOwnCancellation,
 * lockAttendanceOnceMarked) reads the one registration being changed — so a bulk update by `where`
 * (PATCH /api/registrations?where[...]) would slip past them all: a registrant could approve
 * themselves past the organizer and the capacity, or lift a rejection. The app only ever changes
 * one registration at a time, so outside a platform admin a bulk update is refused outright.
 * Only when access control applies; trusted internal writes pass.
 */
const refuseBulkUpdate: CollectionBeforeOperationHook = async ({ args, operation, req }) => {
  if (operation !== 'update') return args
  const { id, overrideAccess } = args as { id?: number | string; overrideAccess?: boolean }
  if (overrideAccess === true || id !== undefined || req.user?.role === 'admin') return args
  throw new APIError('Přihlášky se mění jen po jedné.', 403)
}

/**
 * Attendance is written once and stays — the pořadatel confirms it before saving, and the feedback
 * prompt and the volunteer rating hang off it. A mistake on a participant the obec's admin sets right
 * (it counts against their reliability). Field access (canMarkAttendance) is what actually keeps
 * anyone else out, but Payload drops such a field silently; this runs first (beforeOperation
 * precedes every field pass) purely to answer with a real error instead of a 200 that changed
 * nothing. Only when access control applies (every REST request); a platform admin may still correct
 * — except on an event with unlimited capacity, which keeps no attendance (canMarkAttendance).
 */
const lockAttendanceOnceMarked: CollectionBeforeOperationHook = async ({ args, operation, req }) => {
  if (operation !== 'update') return args
  const { data, id, overrideAccess } = args as {
    data?: { attendanceStatus?: unknown }
    id?: number | string
    overrideAccess?: boolean
  }
  // No id = a bulk update by `where` — refused before this runs (refuseBulkUpdate).
  if (overrideAccess === true || data?.attendanceStatus === undefined || id === undefined) return args
  if (!req.user) return args

  const current = await req.payload.findByID({ collection: 'registrations', id, depth: 0, overrideAccess: true, req })
  if (current.attendanceStatus === data.attendanceStatus) return args
  const event = await req.payload
    .findByID({ collection: 'events', id: requiredRelationNumber(current.event), depth: 0, overrideAccess: true, req })
    .catch(() => null)
  if (event && isUnlimitedCapacity(event.capacity)) {
    throw new APIError('U akce s neomezenou kapacitou se docházka nevyplňuje — dobrovolníky ohodnotíte rovnou.', 400)
  }
  // What happened at the event can be written down only once it's on — and only for someone who was
  // on it: a no-show on a pending or cancelled registration would count against them (lib/reliability).
  if (isMarked(data.attendanceStatus)) {
    if (event && new Date(event.dateTime).getTime() > Date.now()) {
      throw new APIError('Docházku jde zapsat až po začátku akce.', 400)
    }
    if (current.status !== 'approved') {
      throw new APIError('Docházka se zapisuje jen schváleným účastníkům.', 400)
    }
  }
  if (req.user.role === 'admin') return args
  const marked = isMarked(current.attendanceStatus)
  if (marked && current.role !== 'volunteer' && (await attendanceRights(req, requiredRelationNumber(current.event))).correct) {
    if (!isMarked(data.attendanceStatus)) {
      throw new APIError('Docházku jde opravit na jinou, ne smazat.', 400)
    }
    return args
  }
  if (!event || !(await isEventCreator(req, req.user, event))) {
    throw new APIError('Docházku zapisuje jen pořadatel, který akci založil.', 403)
  }
  if (marked) {
    throw new APIError('Docházka je už potvrzená — změnit ji nejde. Chybu může opravit admin obce.', 409)
  }
  return args
}

/**
 * Who may move a registration where. The registrant may only cancel their own — collection-level
 * update access lets them touch it for that, so without this they could PATCH themselves "approved"
 * past the organizer. Approving, rejecting and taking an approved participant back off the event is
 * for whoever runs it: the pořadatel, every spolupořadatel and the obec's admins — though not once
 * their attendance is confirmed, the record of what actually happened. A volunteer is the creator's
 * alone (like inviting them, VolunteerInvitations): nobody else takes one off. Nobody decides about
 * their own registration, though: an obec's admin signed up for a club's event in their obec is
 * there as themselves, a participant like any other. Like lockAttendanceOnceMarked,
 * only when access control applies (every REST request); a platform admin may always.
 */
/**
 * The platform paused sign-ups for this event (globals/OperationalSwitches — a swamped event, a
 * suspicious wave): a new registration is refused with a message to try again later. Existing
 * registrations stay; cancelling still works. Only when access control applies; a platform admin may.
 */
const guardPausedRegistration: CollectionBeforeOperationHook = async ({ args, operation, req }) => {
  if (operation !== 'create') return args
  const { data, overrideAccess } = args as { data?: { event?: unknown }; overrideAccess?: boolean }
  if (overrideAccess === true || req.user?.role === 'admin') return args
  const raw = data?.event
  const eventId = Number(typeof raw === 'object' && raw !== null ? (raw as { id?: unknown }).id : raw)
  if (!Number.isInteger(eventId)) return args
  const { registrationsPausedEventIds } = await readOperationalSwitches(req.payload, Date.now(), req)
  if (registrationsPausedEventIds.includes(eventId)) {
    throw new APIError('Přihlašování na tuhle akci je teď dočasně pozastavené. Zkuste to prosím za chvíli.', 503)
  }
  return args
}

const guardStatusChange: CollectionBeforeOperationHook = async ({ args, operation, req }) => {
  if (operation !== 'update') return args
  const { data, id, overrideAccess } = args as {
    data?: { status?: unknown }
    id?: number | string
    overrideAccess?: boolean
  }
  if (overrideAccess === true || data?.status === undefined || id === undefined) return args
  if (!req.user || req.user.role === 'admin') return args

  const current = await req.payload.findByID({ collection: 'registrations', id, depth: 0, overrideAccess: true, req })
  if (current.status === data.status) return args

  const event = await req.payload
    .findByID({ collection: 'events', id: requiredRelationNumber(current.event), depth: 0, overrideAccess: true, req })
    .catch(() => null)
  const volunteer = current.role === 'volunteer'
  const own = String(requiredRelationNumber(current.user)) === String(req.user.id)
  // Who gets in — participants and volunteers alike — is the event creator's alone: the pořadatel who
  // founded it, or the obec's admins when the obec runs it (Events isEventCreator). Not a
  // spolupořadatel, not a neighbouring obec, not the obec co-organizing someone else's event.
  const manages = event !== null && !own && (await isEventCreator(req, req.user, event))

  if (!manages) {
    if (data.status !== 'cancelled' || !own) {
      throw new APIError(
        volunteer
          ? 'O dobrovolnících na akci rozhoduje jen pořadatel, který ji založil.'
          : own
            ? 'O vlastní přihlášce nerozhodujete — schvaluje ji pořadatel akce, vy ji můžete jen zrušit.'
            : 'Přihlášky schvaluje a zamítá jen pořadatel, který akci založil.',
        403,
      )
    }
    // Cancelling is giving up a live registration. A rejected one "cancelled" by its holder would
    // stop blocking a new sign-up (beforeValidate) — lifting the organizer's decision themselves.
    if (current.status === 'rejected') {
      throw new APIError('Pořadatel vaši účast na téhle akci zrušil — znovu se přihlásit nejde.', 403)
    }
    return args
  }
  if (current.status === 'approved' && current.attendanceStatus && current.attendanceStatus !== 'not_marked') {
    throw new APIError('Docházka je už potvrzená — z akce ho odebrat nejde.', 409)
  }
  // Nobody got to it before the event was over — it stays as it was: never let in, never turned down.
  // (Until then the organizer decides, at the door too.)
  if (current.status === 'pending' && event && hasEventEnded(event.dateTime, event.endDateTime)) {
    throw new APIError('Akce už proběhla — o přihlášce už rozhodnout nejde.', 409)
  }
  // Signing up checks the capacity only without approval (beforeValidate) — with approval, it's
  // letting someone in that uses up a place, so that's where a full event says no. A volunteer
  // takes no participant's place.
  if (data.status === 'approved' && current.status !== 'approved' && !volunteer && event && !isUnlimitedCapacity(event.capacity)) {
    // Two organizers' tabs approving the last place at once would each count the other's approval
    // as not there yet. Holding the event row until this transaction ends makes the second wait and
    // count again — the same lock as signing up (beforeValidate), so the two never interleave.
    await lockRowOrRefuse(req, 'events', event.id)
    const approved = await req.payload.count({
      collection: 'registrations',
      where: { and: [{ event: { equals: event.id } }, { status: { equals: 'approved' } }, PARTICIPANTS_ONLY] },
      overrideAccess: true,
      req,
    })
    if (approved.totalDocs >= event.capacity) {
      throw new APIError('Akce je plná — schválit dalšího účastníka půjde, až se uvolní místo.', 409)
    }
  }
  return args
}

/**
 * Cancelling one's own registration — optionally with an excuse to the organizer — closes
 * REGISTRATION_CUTOFF_HOURS before the start, just like signing up (guardRegistrationWindow): after that
 * the organizer may no longer be watching the app, so whoever can't come calls or e-mails them. The
 * excuse only ever rides along the registrant's own cancellation. Like guardStatusChange, only when
 * access control applies; internal cancellations (leaving the volunteer pool, organizers joining the
 * team) and the event's organizers taking someone off pass.
 */
const guardOwnCancellation: CollectionBeforeOperationHook = async ({ args, operation, req }) => {
  if (operation !== 'update') return args
  const { data, id, overrideAccess } = args as {
    data?: { status?: unknown; excuseMessage?: unknown }
    id?: number | string
    overrideAccess?: boolean
  }
  if (overrideAccess === true || id === undefined || !req.user) return args
  const excuse = typeof data?.excuseMessage === 'string' ? data.excuseMessage.trim() : ''
  if (data?.status !== 'cancelled' && !excuse) return args

  const current = await req.payload.findByID({ collection: 'registrations', id, depth: 0, overrideAccess: true, req })
  const cancelling = data?.status === 'cancelled' && current.status !== 'cancelled'
  const own = String(requiredRelationNumber(current.user)) === String(req.user.id)
  if (excuse && (!cancelling || !own)) {
    throw new APIError('Omluvenku posílá jen přihlášený sám, spolu se zrušením své přihlášky.', 400)
  }
  if (!cancelling || !own) return args

  const event = await req.payload
    .findByID({ collection: 'events', id: requiredRelationNumber(current.event), depth: 0, overrideAccess: true, req })
    .catch(() => null)
  if (event && !isRegistrationOpen(event.dateTime) && req.user.role !== 'admin') {
    throw new APIError(
      // `Odhlásit se z akce lze nejpozději ${REGISTRATION_CUTOFF_HOURS} hodiny před jejím začátkem — zavolejte nebo napište pořadateli.`,
      'Odhlásit se z akce lze jen před jejím začátkem — zavolejte nebo napište pořadateli.',
      400,
    )
  }
  // Giving up an approved place in time is an omluva (lib/reliability) — stampCancellation records it.
  if (current.status === 'approved') req.context[selfCancellationKey(id)] = true
  return args
}

const selfCancellationKey = (id: number | string) => `selfCancellation:${id}`

/**
 * Signing up closes REGISTRATION_CUTOFF_HOURS before the start — whoever still wants to come calls or
 * e-mails the organizer, who may have stopped watching the app by then. Like guardStatusChange, only
 * when access control applies (every REST request); a volunteer joining through an accepted
 * invitation, arranged with the organizer, passes.
 */
const guardRegistrationWindow: CollectionBeforeOperationHook = async ({ args, operation, req }) => {
  if (operation !== 'create') return args
  const { data, overrideAccess } = args as { data?: { event?: unknown }; overrideAccess?: boolean }
  if (overrideAccess === true || !data?.event || !req.user || req.user.role === 'admin') return args

  const event = await req.payload
    .findByID({ collection: 'events', id: requiredRelationNumber(data.event), depth: 0, overrideAccess: true, req })
    // Only "no such event" is for the later checks to answer. Any other failure has already rolled
    // this request's transaction back (killTransaction) — going on would sign up without it.
    .catch((error) => {
      if (error instanceof NotFound) return null
      throw error
    })
  if (event && !isRegistrationOpen(event.dateTime)) {
    throw new APIError(
      // `Přihlásit se na akci lze nejpozději ${REGISTRATION_CUTOFF_HOURS} hodiny před jejím začátkem — zavolejte nebo napište pořadateli.`,
      'Přihlásit se na akci lze jen před jejím začátkem — zavolejte nebo napište pořadateli.',
      400,
    )
  }
  return args
}

/**
 * When a registration was cancelled, and whether it was the registrant giving up their approved place
 * themselves (guardOwnCancellation) rather than anything internal (deleting their account, joining
 * the event's team) — set here, never taken from the client. The excuse is written once, with the
 * cancellation, and stays as it was.
 */
const stampCancellation: CollectionBeforeChangeHook = ({ data, originalDoc, operation, req }) => {
  if (operation !== 'update' || !data || !originalDoc) return data
  if (data.status !== 'cancelled' || originalDoc.status === 'cancelled') {
    data.excuseMessage = originalDoc.excuseMessage ?? null
    return data
  }

  data.cancelledAt = new Date().toISOString()
  data.selfCancelled = Boolean(req.context[selfCancellationKey(originalDoc.id)])
  data.excuseMessage = typeof data.excuseMessage === 'string' ? data.excuseMessage.trim() || null : null
  return data
}

/** The obec's admins may hard-delete registrations in their obec — but not a volunteer's, which is
 * the event creator's alone (guardStatusChange, Events isEventCreator). Like guardStatusChange, only when access control
 * applies — trusted internal deletes (a consented event deletion, an account deletion) pass. */
const guardVolunteerDelete: CollectionBeforeOperationHook = async ({ args, operation, req }) => {
  if (operation !== 'delete') return args
  const { id, where, overrideAccess } = args as { id?: number | string; where?: Where; overrideAccess?: boolean }
  if (overrideAccess === true || !req.user || req.user.role === 'admin') return args

  const volunteers = await req.payload.find({
    collection: 'registrations',
    where: { and: [id !== undefined ? { id: { equals: id } } : (where ?? {}), { role: { equals: 'volunteer' } }] },
    select: { event: true },
    depth: 0,
    pagination: false,
    overrideAccess: true,
    req,
  })
  const eventIds = [...new Set(volunteers.docs.map((r) => requiredRelationNumber(r.event)))]
  if (eventIds.length === 0) return args
  const events = await req.payload.find({
    collection: 'events',
    where: { id: { in: eventIds } },
    select: { organizer: true, organization: true, municipality: true },
    depth: 0,
    pagination: false,
    overrideAccess: true,
    req,
  })
  const creatorOf = await allForReq(req, events.docs.map((e) => () => isEventCreator(req, req.user!, e)))
  if (events.docs.length === eventIds.length && creatorOf.every(Boolean)) return args
  throw new APIError('O dobrovolnících na akci rozhoduje jen pořadatel, který ji založil.', 403)
}

/** Who marked attendance and when — set here, never taken from the client. */
const stampAttendance: CollectionBeforeChangeHook = ({ data, originalDoc, operation, req }) => {
  if (operation !== 'update' || !data || data.attendanceStatus === undefined || !req.user) return data
  if (data.attendanceStatus === originalDoc?.attendanceStatus) return data
  data.attendanceMarkedBy = req.user.id
  data.attendanceMarkedAt = new Date().toISOString()
  return data
}

/** One signs up oneself — never someone else, who'd find themselves on an event they never chose.
 * A platform admin may file anyone's; trusted internal writes (an accepted volunteer invitation,
 * seeds) pass as always. */
const canCreateRegistration: Access = ({ req: { user }, data }) => {
  if (!user) return false
  if (user.role === 'admin') return true
  const registrant = (data as { user?: unknown } | undefined)?.user
  return registrant != null && String(requiredRelationNumber(registrant)) === String(user.id)
}

/** Nobody registers someone as already attended — only a platform admin may set these on create. */
const isPlatformAdminField: FieldAccess = ({ req }) => req.user?.role === 'admin'

const attendanceAccess = { create: isPlatformAdminField, update: canMarkAttendance }

const isOwnRegistrationField: FieldAccess = ({ req, doc }) =>
  Boolean(req.user && doc?.user && String(requiredRelationNumber(doc.user)) === String(req.user.id))

/** Registrations a user may act on: their own (to register/cancel), or any belonging to an
 * event they organize/co-organize or whose municipality they administer (to approve/reject
 * and mark attendance). Shared by read and update access — resolved to plain event ids up
 * front instead of `event.organizer` / `event.coOrganizers` paths inside the access query,
 * since OR-ing several relationship joins there matched every row. */
const ownOrManagedRegistrationsWhere = async (req: Parameters<Access>[0]['req']): Promise<Where> => {
  const { user, payload } = req
  const administeredIds = await getAdministeredMunicipalityIds(payload, user!.id, req)
  const manageableEventsWhere: Where[] = [{ organizer: { equals: user!.id } }, { coOrganizers: { in: [user!.id] } }]
  if (administeredIds.length > 0) {
    manageableEventsWhere.push({ municipality: { in: administeredIds } })
    // A neighbouring obec from the mikroregion co-organizing the event — its admins run it too.
    const obecOrganizationIds = [...(await municipalityOrganizationIds(req, administeredIds)).values()]
    if (obecOrganizationIds.length > 0) manageableEventsWhere.push({ coOrganizations: { in: obecOrganizationIds } })
  }
  const manageableEvents = await payload.find({
    collection: 'events',
    where: { or: manageableEventsWhere },
    select: { organizer: true },
    depth: 0,
    pagination: false,
    overrideAccess: true,
    req,
  })

  const or: Where[] = [{ user: { equals: user!.id } }]
  if (manageableEvents.docs.length > 0) or.push({ event: { in: manageableEvents.docs.map((e) => e.id) } })
  return { or }
}

/** Once per request: a registrations list with depth asks again for every populated relation. */
const ownOrManagedRegistrationsCached = (req: Parameters<Access>[0]['req']): Promise<Where> =>
  perRequest(req, `registrationAccess:${req.user!.id}`, () => ownOrManagedRegistrationsWhere(req))

/** "Kdo dále jde" is only for the event's organizer and the obec's admin — a registration is
 * readable by the registrant themself, the event's organizer/co-organizers, an admin of the event's
 * municipality and a platform admin. Everyone else gets participant counts only, via the public
 * /api/events/registration-counts route. */
const canReadRegistration: Access = async ({ req }) => {
  if (!req.user) return false
  const visible: Where = { deletedAt: { exists: false } }
  if (req.user.role === 'admin') return visible
  return { and: [visible, await ownOrManagedRegistrationsCached(req)] }
}

/** Approving/rejecting/marking attendance is limited the same way as reading (event's
 * organizer/co-organizers, the municipality's admin, or a platform admin); a participant may
 * additionally update their own registration to cancel it. Without this, `isLoggedIn` alone let
 * any logged-in user PATCH any registration in the system, including other people's. */
const canUpdateRegistration: Access = async ({ req }) => {
  if (!req.user) return false
  if (req.user.role === 'admin') return true
  return ownOrManagedRegistrationsCached(req)
}

export const Registrations: CollectionConfig = {
  slug: 'registrations',
  labels: {
    singular: 'Registration',
    plural: 'Registrations',
  },
  admin: {
    useAsTitle: 'id',
    defaultColumns: ['event', 'user', 'status', 'attendanceStatus', 'updatedAt'],
  },
  access: {
    read: canReadRegistration,
    create: canCreateRegistration,
    update: canUpdateRegistration,
    // Platform superadmin everywhere, or a municipality admin scoped to their own
    // municipality (traverses the relationship: registration -> event -> municipality).
    delete: isPlatformOrMunicipalityAdmin('event.municipality'),
  },
  fields: [
    {
      name: 'event',
      type: 'relationship',
      relationTo: 'events',
      required: true,
      // Set on sign-up and fixed from then on — a registrant moving theirs onto another event would
      // skip that event's approval, capacity and every sign-up check (beforeValidate).
      access: { update: isPlatformAdminField },
    },
    {
      name: 'user',
      type: 'relationship',
      relationTo: 'users',
      required: true,
      // Nobody hands their registration to someone else, who'd find themselves on an event they
      // never chose (canCreateRegistration).
      access: { update: isPlatformAdminField },
    },
    {
      name: 'status',
      type: 'select',
      required: true,
      index: true,
      defaultValue: 'pending',
      // A sign-up always starts as what the event decides — pending, or approved straight away
      // without approval (beforeValidate) — never as whatever the client sends: self-approved past
      // the organizer and the capacity. Moving it on is guardStatusChange's.
      access: { create: isPlatformAdminField },
      options: [
        { label: 'Pending', value: 'pending' },
        { label: 'Approved', value: 'approved' },
        { label: 'Rejected', value: 'rejected' },
        { label: 'Cancelled', value: 'cancelled' },
      ],
      admin: {
        description: '"Smí přijít" — whether the registration itself is allowed, not whether they attended.',
      },
    },
    {
      name: 'role',
      type: 'select',
      defaultValue: 'participant',
      // Only an accepted VolunteerInvitation makes someone a volunteer (overrideAccess) — nobody
      // signs up as one, or turns their own participant registration into one.
      access: { create: isPlatformAdminField, update: isPlatformAdminField },
      options: [
        { label: 'Participant', value: 'participant' },
        { label: 'Volunteer', value: 'volunteer' },
      ],
      admin: {
        description:
          'A volunteer helps run the event (an accepted VolunteerInvitation) — approved straight away, and not counted against capacity.',
      },
    },
    {
      name: 'excuseMessage',
      type: 'textarea',
      maxLength: 1000,
      // The registrant's own words, sent along with cancelling their registration (guardOwnCancellation).
      access: { create: isPlatformAdminField, update: isOwnRegistrationField },
      admin: {
        description: `Omluvenka — sent by the registrant when cancelling, at the latest ${REGISTRATION_CUTOFF_HOURS} hours before the event.`,
      },
    },
    {
      name: 'cancelledAt',
      type: 'date',
      access: { create: isPlatformAdminField, update: isPlatformAdminField },
      admin: { position: 'sidebar', readOnly: true },
    },
    {
      // Set by stampCancellation — never by a client.
      name: 'selfCancelled',
      type: 'checkbox',
      defaultValue: false,
      access: { create: isPlatformAdminField, update: isPlatformAdminField },
      admin: {
        position: 'sidebar',
        readOnly: true,
        description: 'The registrant gave up their approved place themselves — an omluva in their reliability (lib/reliability).',
      },
    },
    {
      name: 'attendanceStatus',
      type: 'select',
      defaultValue: 'not_marked',
      access: attendanceAccess,
      options: [
        { label: 'Not marked', value: 'not_marked' },
        { label: 'Attended', value: 'attended' },
        { label: 'No-show', value: 'no_show' },
        { label: 'Excused', value: 'excused' },
      ],
      admin: {
        description: 'What actually happened — set by the organizer after the event, on the manage-event page.',
      },
    },
    {
      name: 'attendanceMarkedAt',
      type: 'date',
      access: attendanceAccess,
      admin: { position: 'sidebar' },
    },
    {
      name: 'attendanceMarkedBy',
      type: 'relationship',
      access: attendanceAccess,
      relationTo: 'users',
      admin: {
        description: 'The organizer who marked attendance.',
        position: 'sidebar',
      },
    },
    deletedAtField,
  ],
  hooks: {
    beforeValidate: [
      async ({ data, req, operation, originalDoc }) => {
        if (!data?.event || !data?.user) return data

        if (operation === 'update' && originalDoc?.event === data.event && originalDoc?.user === data.user) {
          return data
        }

        // A cancelled registration doesn't block re-registering — both rows stay in
        // history (cancel + re-register), which matches append-only event tracking (brief §A2)
        // better than the old hard-delete-and-recreate flow did. A rejected one does, for good:
        // whoever runs the event turned them down or took them off it (guardStatusChange), and
        // there's nobody to appeal to — the same as offering help (VolunteerInvitations).
        const existing = await req.payload.find({
          collection: 'registrations',
          where: {
            and: [
              { event: { equals: data.event } },
              { user: { equals: data.user } },
              { status: { not_equals: 'cancelled' } },
            ],
          },
          limit: 1,
          // On the request's own connection and transaction — a second one per sign-up is what
          // runs the pool dry under a rush on one event.
          req,
        })

        if (existing.docs[0]?.status === 'rejected') {
          throw new APIError('Pořadatel vaši účast na téhle akci zrušil — znovu se přihlásit nejde.', 400)
        }
        if (existing.docs.length > 0) {
          throw new APIError('Na akci už jste přihlášení.', 400)
        }

        if (operation === 'create') {
          const event = await req.payload.findByID({
            collection: 'events',
            id: data.event,
            depth: 0,
            overrideAccess: true,
            req,
          })
          const organizerIds = [event.organizer, ...(event.coOrganizers ?? [])].map((u) =>
            String(typeof u === 'object' ? u.id : u),
          )

          // A cancelled event takes nobody — its registrants have been told it's off.
          if (event.deletedAt || event.status === 'cancelled') {
            throw new APIError('Akce byla zrušena — přihlásit se na ni nejde.', 400, undefined, true)
          }
          // A draft takes nobody until its creator publishes it.
          if (event.isDraft) {
            throw new APIError('Akce ještě není zveřejněná — přihlásit se na ni nejde.', 400, undefined, true)
          }

          // Whoever runs the event takes part in it automatically — the pořadatel, every
          // spolupořadatel and, whenever the obec runs or co-organizes it, each of its admins. A
          // registration would only use up one of the participants' spots. On anyone else's event
          // they sign up like everyone else — as themselves, never for their organization or obec.
          if (organizerIds.includes(String(data.user))) {
            throw new APIError(
              'Tuto akci pořádáte — na vlastní akci se nepřihlašujete, počítá se s vámi automaticky a nezabíráte místo účastníkům.',
              400,
            )
          }
          if ((await getEventTeamUserIds(req.payload, event, { req })).includes(String(data.user))) {
            throw new APIError(
              'Tuto akci pořádá vaše obec — jako její admin se na ni nepřihlašujete, počítá se s vámi automaticky a nezabíráte místo účastníkům.',
              400,
            )
          }
          if (data.role !== 'volunteer' && event.registrationApprovalMode === 'auto') {
            // Brief §4/§8 — "auto" registers everyone immediately, so the capacity check has
            // to happen server-side here, not just as a disabled button on the frontend (that
            // read can be stale). What happens to a signup that arrives once it's already full
            // under "auto" (waitlist vs. hard reject) is still an open question (brief §8) —
            // for now it's a hard reject, the simplest safe behavior.
            //
            // A hundred people taking the last place in the same second would each count the
            // others' rows as not there yet (uncommitted) and all get in. Holding the event row
            // until this transaction ends makes them queue: each counts only once the one before it
            // has committed, so the count is exact. Only events that can fill up pay for the wait.
            // Read before the lock — it depends on the person, not on the event, and every statement
            // held under the lock is one the whole queue behind it waits for.
            const { restrictedUntil } = await reliabilityOf(req.payload, data.user, { req })
            if (!isUnlimitedCapacity(event.capacity)) await lockRowOrRefuse(req, 'events', event.id)
            const activeCount = await req.payload.count({
              collection: 'registrations',
              where: {
                and: [{ event: { equals: data.event } }, { status: { in: ['pending', 'approved'] } }, PARTICIPANTS_ONLY],
              },
              overrideAccess: true,
              req,
            })
            if (activeCount.totalDocs >= event.capacity) {
              throw new APIError('Akce je plná — všechna místa jsou obsazená.', 400)
            }
            // Whoever has gone NO_SHOW_LIMIT times without a word lately waits for the organizer,
            // here too (lib/reliability) — the place is held for them meanwhile, as counted above.
            data.status = restrictedUntil ? 'pending' : 'approved'
          }
        }

        return data
      },
    ],
    beforeOperation: [
      guardPausedRegistration,
      refuseBulkUpdate,
      guardRegistrationWindow,
      guardStatusChange,
      guardOwnCancellation,
      lockAttendanceOnceMarked,
      guardVolunteerDelete,
    ],
    beforeChange: [stampAttendance, stampCancellation],
    // Everything that only tells someone (notifications, e-mails, queued reminders) waits until the
    // registration has committed: under a rush on one event the row lock on it (beforeValidate) is
    // held only as long as the write itself, and a sign-up that rolls back never announces itself.
    afterChange: [
      deferredUntilCommit(notifyOnRegistrationChange),
      broadcastCapacityChange,
      deferredUntilCommit(dropReminderWhenNoLongerComing),
      auditAttendanceCorrection,
      deferredUntilCommit(scheduleFeedbackOnAttendance),
      deferredUntilCommit(scheduleFeedbackOnUnlimitedApproval),
      deferredUntilCommit(notifyOnNoShow),
    ],
  },
  timestamps: true,
}
