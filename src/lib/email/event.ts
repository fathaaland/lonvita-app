import type { Payload, PayloadRequest } from 'payload'

import { APP_TIME_ZONE } from '@/lib/date'
import { relationNumber } from '@/lib/relations'

import type { EmailBlock } from './layout'

const prague = (iso: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('cs-CZ', { timeZone: APP_TIME_ZONE, ...options }).format(new Date(iso))

/** "5. 12. 2026" */
export const emailDate = (iso: string) => prague(iso, { day: 'numeric', month: 'numeric', year: 'numeric' })
/** "14:00" */
export const emailTime = (iso: string) => prague(iso, { hour: 'numeric', minute: '2-digit' })
/** "5. 12. 2026 v 14:00" */
export const emailDateTime = (iso: string) => `${emailDate(iso)} v ${emailTime(iso)}`

type EventLike = {
  title: string
  dateTime?: string | null
  locationText?: string | null
  municipality?: unknown
  organization?: unknown
  organizer?: unknown
}

export type EmailEvent = {
  title: string
  /** Empty when the event's start isn't known. */
  date: string
  time: string
  place: string
  /** Who runs it — its organization, or the pořadatel's name. */
  organizer: string
  /** The obec it is held in. */
  obec: string
}

/** What the templates say about an event. A name that can't be read is left empty — an e-mail goes
 * out without that line rather than not at all. */
export async function loadEmailEvent(payload: Payload, event: EventLike, req?: PayloadRequest): Promise<EmailEvent> {
  const nameOf = async (collection: 'municipalities' | 'organizations', value: unknown): Promise<string> => {
    const id = relationNumber(value as never)
    if (id === null) return ''
    try {
      const doc = await payload.findByID({ collection, id, depth: 0, overrideAccess: true, req })
      return doc?.name ?? ''
    } catch {
      return ''
    }
  }
  const [obec, organization] = await Promise.all([
    nameOf('municipalities', event.municipality),
    nameOf('organizations', event.organization),
  ])
  let organizer = organization
  const organizerId = relationNumber(event.organizer as never)
  if (!organizer && organizerId !== null) {
    try {
      const profile = await payload.find({
        collection: 'profiles',
        where: { user: { equals: organizerId } },
        depth: 0,
        limit: 1,
        overrideAccess: true,
        req,
      })
      organizer = profile.docs[0]?.fullName?.trim() ?? ''
    } catch {
      organizer = ''
    }
  }
  return {
    title: event.title,
    date: event.dateTime ? emailDate(event.dateTime) : '',
    time: event.dateTime ? emailTime(event.dateTime) : '',
    place: event.locationText ?? '',
    organizer,
    obec,
  }
}

/** The templates' box: Akce / Kdy / Kde / Pořádá. */
export const eventBox = (event: EmailEvent): EmailBlock => ({
  facts: [
    ['Akce', event.title],
    ['Kdy', [event.date, event.time].filter(Boolean).join(', ')],
    ['Kde', event.place],
    ['Pořádá', event.organizer],
  ],
})

/** " (5. 12. 2026)", or " (5. 12. 2026, 14:00)" — nothing when the date isn't known. */
export const inBrackets = (...parts: string[]) => {
  const known = parts.filter(Boolean).join(', ')
  return known ? ` (${known})` : ''
}
