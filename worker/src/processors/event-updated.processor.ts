import {
  DATE_FIELDS,
  NOTIFIABLE_EDIT_FIELDS,
  changedNotifiableFields,
  getEventRegistrants,
} from '@/collections/shared/eventNotifications'
import { sendNotificationToMany } from '@/collections/shared/notify'
import { rescheduleEventReminders } from '@/collections/shared/reminders'
import { formatPragueDateTime } from '@/lib/date'
import { eventBox, loadEmailEvent } from '@/lib/email/event'
import { summarizeEventChanges } from '@/lib/email/event-changes'
import { composeEmail } from '@/lib/email/layout'
import { logger } from '@/lib/logger'
import { emailUsageOfEvent } from '@/lib/usage/email-usage'

import { getWorkerPayload } from '../runtime/payload'

import type { EventUpdatedJobData, EventUpdatedJobResult } from '@/lib/queue/contracts'
import { requiredRelationNumber } from '@/lib/relations'

type DispatchContext = { jobId?: string }

/**
 * "Akce byla upravena" for every registrant — in-app and e-mail; never by SMS (Lonvita texts only a
 * cancellation, lib/billing/sms). Runs a minute after the
 * first edit of a burst and diffs the event as it is now against that edit's starting point, so
 * a rolled-back edit, or one undone straight away, tells nobody anything.
 *
 * Only moving the reminders can fail the job (and retry it); delivery never throws, so a retry
 * can't announce the same edit twice.
 */
export const processEventUpdatedJob = async (
  data: EventUpdatedJobData,
  context: DispatchContext = {},
): Promise<EventUpdatedJobResult> => {
  const payload = await getWorkerPayload()

  const skip = (reason: string): EventUpdatedJobResult => {
    logger.info('Event update notification skipped', { event: 'event.update_skipped', eventId: data.eventId, reason })
    return { notified: 0, skipped: reason }
  }

  // find, not findByID: a missing event is a skip, but a database error has to fail the job.
  const found = await payload.find({
    collection: 'events',
    where: { id: { equals: data.eventId } },
    depth: 0,
    limit: 1,
    overrideAccess: true,
  })
  const event = found.docs[0]
  if (!event) return skip('event_missing')
  // Cancelled since — the cancellation job tells everyone instead.
  if (event.deletedAt) return skip('event_cancelled')

  const changedFields = changedNotifiableFields(data.before, event as unknown as Record<string, unknown>)
  if (changedFields.length === 0) return skip('no_changes')

  if (changedFields.some((field) => DATE_FIELDS.has(field))) {
    await rescheduleEventReminders(payload, event)
  }

  const { userIds } = await getEventRegistrants(payload, event.id, requiredRelationNumber(event.organizer))
  if (userIds.length === 0) return skip('no_registrants')

  const changedLabels = [...new Set(changedFields.map((field) => NOTIFIABLE_EDIT_FIELDS[field]))].join(', ')
  const when = formatPragueDateTime(event.dateTime)
  const mail = await loadEmailEvent(payload, event)
  // Stable across retries of this job, unique to it — dedupes the queued e-mails.
  const announcementId = `event-updated-${event.id}-${context.jobId ?? Date.now()}`

  const sent = await sendNotificationToMany(
    payload,
    userIds,
    {
      category: 'event_changes',
      title: 'Akce byla upravena',
      message: `Akce „${event.title}“, na kterou jste přihlášeni, byla upravena (změna: ${changedLabels}). Nově: ${when}, ${event.locationText}.`,
      link: `/akce/${event.id}`,
      emailUsage: emailUsageOfEvent(event, 'change'),
      email: composeEmail(`Změna u akce ${event.title}`, {
        preheader: 'Podívejte se, co se změnilo. Vaše přihláška platí dál.',
        footer: { kind: 'critical' },
        blocks: [
          'pořadatel upravil akci, na kterou jste přihlášeni. Vaše přihláška platí dál.',
          'Co se změnilo:',
          { list: summarizeEventChanges(data.before, event as unknown as Record<string, unknown>, changedFields) },
          eventBox(mail),
          'Pokud vám změna nevyhovuje, odhlaste se prosím v aplikaci v části Moje akce.',
          { button: ['Zobrazit akci', `/akce/${event.id}`] },
        ],
      }),
      critical: true,
    },
    { jobIdPrefix: announcementId },
  )

  logger.info('Event update announced', {
    event: 'event.update_notified',
    eventId: event.id,
    changedFields,
    registrants: userIds.length,
    inApp: sent.inApp,
    emails: sent.emails,
  })
  return { notified: userIds.length }
}
