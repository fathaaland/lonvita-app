import { sendCancellationSms, sendNotificationToMany, type SmsOutcome } from '@/collections/shared/notify'
import { reportSmsShortfall } from '@/lib/billing/sms-shortfall'
import { cancelEventReminders } from '@/collections/shared/reminders'
import { smsSentForCapacity } from '@/lib/capacity'
import { recordAuditLog } from '@/collections/shared/auditLog'
import { CANCELLATION_ANNOUNCED_ACTION } from '@/collections/shared/eventNotifications'
import { emailDate, emailTime } from '@/lib/email/event'
import { composeEmail } from '@/lib/email/layout'
import { logger, serializeError } from '@/lib/logger'
import { relationNumber } from '@/lib/relations'
import type { EmailUsageTag } from '@/lib/queue/contracts'

import { getWorkerPayload } from '../runtime/payload'

import type { EventCancelledJobData, EventCancelledJobResult } from '@/lib/queue/contracts'

type DispatchContext = { jobId?: string }

/**
 * "Akce byla zrušena" for every registrant — in-app, e-mail and (an event of at most
 * fewer than SMS_LARGE_EVENT_CAPACITY places only) SMS — and none of the event's
 * reminders go out anymore. Works from the snapshot in the job: a consented delete has removed
 * the event and its registrations by now. An event that's still there and not cancelled means
 * the cancel rolled back (or was undone) — then nobody hears anything.
 */
export const processEventCancelledJob = async (
  data: EventCancelledJobData,
  context: DispatchContext = {},
): Promise<EventCancelledJobResult> => {
  const payload = await getWorkerPayload()

  // find, not findByID: "gone" is the hard-delete case, but a database error has to fail the job.
  const found = await payload.find({
    collection: 'events',
    where: { id: { equals: data.eventId } },
    depth: 0,
    limit: 1,
    overrideAccess: true,
  })
  const event = found.docs[0]
  if (event && !event.deletedAt) {
    logger.info('Event cancellation notification skipped', {
      event: 'event.cancel_skipped',
      eventId: data.eventId,
      reason: 'not_cancelled',
    })
    return { notified: 0, skipped: 'not_cancelled' }
  }

  // First, and the only step that can fail the job — so a retry never re-announces.
  await cancelEventReminders(data.eventId, data.registrationIds)

  const startsAt = data.startsAt ?? event?.dateTime
  const announcementId = `event-cancelled-${data.eventId}-${context.jobId ?? Date.now()}`
  const when = startsAt ? `, která se měla konat ${emailDate(startsAt)} v ${emailTime(startsAt)},` : ''
  const cancelledEmail = (second: string) =>
    composeEmail(`Akce ${data.title} je zrušená`, {
      preheader: startsAt ? `Akce ${emailDate(startsAt)} v ${emailTime(startsAt)} se nekoná.` : 'Akce se nekoná.',
      footer: { kind: 'critical' },
      blocks: [
        `akce ${data.title}${when} je zrušená. ${second}`,
        'Další akce ve vaší obci najdete v aplikaci.',
        { button: ['Prohlédnout akce v obci', '/'] },
      ],
    })
  // Jobs from before the obec travelled in them: the (soft-deleted) event still says whose it was.
  const obecId = data.municipalityId ?? relationNumber(event?.municipality)
  // On the obec's overview of who mails how much (lib/usage/email-usage).
  const emailUsage: EmailUsageTag | undefined =
    obecId === null
      ? undefined
      : {
          municipalityId: obecId,
          organizationId: data.organizationId ?? relationNumber(event?.organization),
          eventId: Number(data.eventId),
          kind: 'cancellation',
        }
  const sent = await sendNotificationToMany(
    payload,
    data.userIds,
    {
      category: 'event_changes',
      title: 'Akce byla zrušena',
      message: `Akce „${data.title}“, na kterou jste byli přihlášeni, byla zrušena.`,
      email: cancelledEmail('Vaše přihláška tím zaniká a nemusíte nic dalšího dělat.'),
      emailUsage,
      critical: true,
    },
    { jobIdPrefix: announcementId },
  )
  const municipalityId = obecId
  // A bigger event (unlimited included) hears it in-app and by e-mail only — both the pořadatel and
  // the participants were told so up front. Unknown capacity (an old job, event gone): no SMS.
  const capacity = data.capacity ?? event?.capacity
  const smsAllowed = smsSentForCapacity(capacity)
  // Never more texts than there are places — however many signed up while waiting for approval.
  const smsUserIds = (data.smsUserIds ?? data.userIds).slice(0, typeof capacity === 'number' ? capacity : 0)
  const sms: SmsOutcome =
    municipalityId === null || !smsAllowed
      ? { wanted: 0, queued: 0, withheld: 0 }
      : await sendCancellationSms(payload, municipalityId, smsUserIds, data.title, announcementId, {
          // Whose event it was — the obec sees in its overview who used its SMS package.
          organizationId: data.organizationId ?? relationNumber(event?.organization),
          startsAt,
        })
  if (municipalityId !== null) {
    await reportSmsShortfall(payload, {
      municipalityId,
      organizerId: data.organizerId ?? relationNumber(event?.organizer),
      eventTitle: data.title,
      outcome: sms,
      dedupPrefix: announcementId,
    })
  }

  // An invitation or offer that was still waiting is void now (withdrawn with the cancel) — whoever
  // was asked, or offered, would otherwise wait for an answer about an event that's gone.
  const volunteerUserIds = data.volunteerUserIds ?? []
  if (volunteerUserIds.length > 0) {
    await sendNotificationToMany(
      payload,
      volunteerUserIds,
      {
        category: 'event_changes',
        title: 'Akce byla zrušena',
        message: `Akce „${data.title}“, na kterou jste měli pomáhat jako dobrovolník (pozvánka nebo vaše nabídka ještě čekala), byla zrušena.`,
        email: cancelledEmail('Pozvánka k pomoci na této akci tím propadá. Děkujeme za ochotu.'),
        emailUsage,
        critical: true,
      },
      { jobIdPrefix: `${announcementId}-volunteers` },
    )
  }

  // What the catch-up in sync-statuses looks for: without it, a cancel is announced again from there.
  // Not worth failing the job over — a retry would tell everyone twice.
  await recordAuditLog(payload, {
    action: CANCELLATION_ANNOUNCED_ACTION,
    targetCollection: 'events',
    targetId: data.eventId,
    metadata: {
      registrants: data.userIds.length,
      volunteers: volunteerUserIds.length,
      inApp: sent.inApp,
      emails: sent.emails,
      sms: sms.queued,
      smsWithheld: sms.withheld,
    },
  }).catch((error) =>
    logger.error('Event cancellation announcement not recorded', {
      event: 'event.cancel_record_failed',
      eventId: data.eventId,
      ...serializeError(error),
    }),
  )

  logger.info('Event cancellation announced', {
    event: 'event.cancel_notified',
    eventId: data.eventId,
    registrants: data.userIds.length,
    volunteers: volunteerUserIds.length,
    inApp: sent.inApp,
    emails: sent.emails,
    sms: sms.queued,
    smsWithheld: sms.withheld,
    smsSkippedForCapacity: !smsAllowed,
  })
  return { notified: data.userIds.length }
}
