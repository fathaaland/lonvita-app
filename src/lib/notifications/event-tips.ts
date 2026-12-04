import { sql } from '@payloadcms/db-postgres'

import { isReadOnly } from '@/lib/billing/status'
import { isUnlimitedCapacity } from '@/lib/capacity'
import { APP_TIME_ZONE, pragueDateKey, pragueStartOfDay } from '@/lib/date'
import { composeEmail } from '@/lib/email/layout'
import { listUnsubscribeHeaders, unsubscribeUrl } from '@/lib/email/unsubscribe'
import { logger } from '@/lib/logger'
import { BULK_PRIORITY, chunked, enqueueEmailBatches, planEmailBatches } from '@/lib/queue/queues'
import { relationId } from '@/lib/relations'

import type { EmailEventCard } from '@/lib/email/layout'
import type { EventTipsDigestJobResult } from '@/lib/queue/contracts'
import type { Payload } from 'payload'

/**
 * "Novinky a tipy na akce" — the e-mail the profile's switch of the same name (the `marketing`
 * consent) stands for. Decided 1. 12. 2026:
 *  - every 14 days, Thursday morning: the job runs weekly and each person is due 13+ days after
 *    their last one (Profiles.lastTipsSentAt), so it's two weeks for everyone without a global clock;
 *  - the events of their home obec from tomorrow for TIPS_WINDOW_DAYS (17 — three days overlap with
 *    the next one, so an event on its edge isn't missed), that they can still sign up for and aren't
 *    on already (registered, organizing);
 *  - ranked by how many of their interests (onboarding's categories) an event matches, then the ones
 *    not in their previous e-mail, then the sooner; at most TIPS_MAX_EVENTS;
 *  - never an empty e-mail;
 *  - nothing for an obec that is read-only or terminated for not paying.
 * Microregion events and a separate sending subdomain are left for later.
 */
export const TIPS_WINDOW_DAYS = 17
export const TIPS_MAX_EVENTS = 6
/** Fewer events than this match their interests → the rest is filled with other events of the obec. */
export const TIPS_MIN_MATCHED = 3
/** The job runs weekly; 13 days (not 14) so a run that starts a few minutes earlier still counts. */
export const TIPS_DUE_AFTER_MS = 13 * 24 * 60 * 60 * 1000
/** "Zbývají 3 místa" from this many free places down; above it the places aren't worth a line. */
const FEW_SPOTS = 5

export type TipEvent = {
  id: string
  title: string
  dateTime: string
  locationText?: string | null
  categoryIds: string[]
  /** The organizer and co-organizers — they don't need a tip about their own event. */
  teamIds: string[]
  capacity: number
  approved: number
}

export type TipsReader = {
  interests: string[]
  /** What their previous e-mail held — goes last this time. */
  lastEventIds: string[]
  /** Events they are signed up for (pending or approved), in any role. */
  registeredEventIds: Set<string>
  userId: string
}

export type TipsSelection = {
  /** By their interests (or, without interests, the nearest). */
  main: TipEvent[]
  /** "Další akce v obci" — fill-up when fewer than TIPS_MIN_MATCHED match their interests. */
  more: TipEvent[]
  byInterests: boolean
  /** Everything they could go to in the window — the button's "všech N akcí". */
  available: number
}

/** What a reader could still go to: not theirs, not signed up for already. */
const availableFor = (events: TipEvent[], reader: TipsReader) =>
  events.filter((e) => !reader.registeredEventIds.has(e.id) && !e.teamIds.includes(reader.userId))

export function pickTips(events: TipEvent[], reader: TipsReader): TipsSelection {
  const candidates = availableFor(events, reader)
  const interests = new Set(reader.interests)
  const sentBefore = new Set(reader.lastEventIds)
  const matches = (e: TipEvent) => e.categoryIds.filter((c) => interests.has(c)).length
  // Not in the previous e-mail first, then the sooner.
  const byFreshness = (a: TipEvent, b: TipEvent) =>
    Number(sentBefore.has(a.id)) - Number(sentBefore.has(b.id)) || a.dateTime.localeCompare(b.dateTime)

  if (interests.size === 0) {
    return { main: [...candidates].sort(byFreshness).slice(0, TIPS_MAX_EVENTS), more: [], byInterests: false, available: candidates.length }
  }

  const matched = candidates
    .filter((e) => matches(e) > 0)
    .sort((a, b) => matches(b) - matches(a) || byFreshness(a, b))
    .slice(0, TIPS_MAX_EVENTS)
  const more =
    matched.length < TIPS_MIN_MATCHED
      ? candidates
          .filter((e) => matches(e) === 0)
          .sort(byFreshness)
          .slice(0, TIPS_MAX_EVENTS - matched.length)
      : []
  return { main: matched, more, byInterests: true, available: candidates.length }
}

const prague = (iso: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('cs-CZ', { timeZone: APP_TIME_ZONE, ...options }).format(new Date(iso))

export function spotsLabel(capacity: number, approved: number): string | null {
  if (isUnlimitedCapacity(capacity)) return 'Bez omezení počtu míst'
  const free = Math.max(0, capacity - approved)
  if (free === 0 || free > FEW_SPOTS) return null
  if (free === 1) return 'Zbývá poslední místo'
  return free <= 4 ? `Zbývají ${free} místa` : `Zbývá ${free} míst`
}

type Category = { name: string; color?: string | null }

const cardOf = (event: TipEvent, categories: Map<string, Category>): EmailEventCard => ({
  weekday: prague(event.dateTime, { weekday: 'short' }),
  day: prague(event.dateTime, { day: 'numeric', month: 'numeric' }),
  time: prague(event.dateTime, { hour: 'numeric', minute: '2-digit' }),
  title: event.title,
  path: `/akce/${event.id}`,
  categories: event.categoryIds.flatMap((id) => {
    const category = categories.get(id)
    return category ? [category] : []
  }),
  place: event.locationText,
  spots: spotsLabel(event.capacity, event.approved),
})

/** The e-mail for one reader; null when there is nothing to send. */
export function tipsEmail(
  selection: TipsSelection,
  { obec, userId, interests, categories }: { obec: string; userId: string; interests: string[]; categories: Map<string, Category> },
): { subject: string; body: string; headers: Record<string, string> } | null {
  const shown = [...selection.main, ...selection.more]
  if (shown.length === 0) return null
  const top = shown[0].title
  const subject = shown.length > 1 ? `Co se chystá v obci ${obec}: ${top} a další akce` : `Co se chystá v obci ${obec}: ${top}`

  // The interests the shown events actually match, in the reader's order.
  const shownCategories = new Set(selection.main.flatMap((e) => e.categoryIds))
  const matchedNames = interests.filter((id) => shownCategories.has(id)).flatMap((id) => categories.get(id)?.name ?? [])
  const preheader =
    selection.byInterests && matchedNames.length > 0
      ? `Vybráno podle vašich zájmů: ${matchedNames.join(', ')}`
      : `Akce v obci ${obec} v příštích dvou týdnech`

  const card = (e: TipEvent) => cardOf(e, categories)
  const { body } = composeEmail(subject, {
    preheader,
    blocks: [
      `vybrali jsme pro vás akce, které se v příštích dvou týdnech chystají v obci ${obec}.`,
      selection.main.length > 0 && {
        events: selection.main.map(card),
        heading: selection.byInterests ? 'Podle vašich zájmů' : 'Akce ve vaší obci',
      },
      selection.more.length > 0 && { events: selection.more.map(card), heading: 'Další akce v obci' },
      {
        button: [selection.available >= 5 ? `Zobrazit všech ${selection.available} akcí` : 'Zobrazit akce v obci', '/'],
      },
    ],
    footer: { kind: 'marketing', obec, unsubscribeUrl: unsubscribeUrl(userId) },
  })
  return { subject, body, headers: listUnsubscribeHeaders(userId) }
}

/** ISO week of the Prague day `now` falls on, "2026-49" — one digest per week per person. */
export function tipsWeekKey(now: Date): string {
  const [y, m, d] = pragueDateKey(now.toISOString()).split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1, d))
  const weekday = date.getUTCDay() || 7
  date.setUTCDate(date.getUTCDate() + 4 - weekday) // the Thursday of the ISO week
  const yearStart = Date.UTC(date.getUTCFullYear(), 0, 1)
  const week = Math.ceil(((date.getTime() - yearStart) / 86_400_000 + 1) / 7)
  return `${date.getUTCFullYear()}-${String(week).padStart(2, '0')}`
}

export const tipsJobIdPrefix = (now: Date) => `tips-${tipsWeekKey(now)}`

const IN_CHUNK = 1000

type Recipient = { userId: string; email: string; obec: string; interests: string[]; lastEventIds: string[] }

/** Everyone with an active marketing consent, a home obec and an address, who is due for one. */
async function dueRecipients(payload: Payload, now: Date): Promise<Recipient[]> {
  const consents = await payload.find({
    collection: 'consents',
    where: { and: [{ type: { equals: 'marketing' } }, { revokedAt: { exists: false } }] },
    select: { user: true },
    depth: 0,
    pagination: false,
    overrideAccess: true,
  })
  const userIds = [...new Set(consents.docs.flatMap((c) => relationId(c.user) ?? []))]
  const dueBefore = now.getTime() - TIPS_DUE_AFTER_MS
  const recipients: Recipient[] = []

  for (const ids of chunked(userIds, IN_CHUNK)) {
    const [users, profiles] = await Promise.all([
      payload.find({
        collection: 'users',
        where: { and: [{ id: { in: ids } }, { anonymizedAt: { exists: false } }] },
        select: { email: true },
        depth: 0,
        pagination: false,
        overrideAccess: true,
      }),
      payload.find({
        collection: 'profiles',
        where: { and: [{ user: { in: ids } }, { municipality: { exists: true } }, { deletedAt: { exists: false } }] },
        select: { user: true, municipality: true, interests: true, lastTipsSentAt: true, lastTipsEventIds: true },
        depth: 0,
        pagination: false,
        overrideAccess: true,
      }),
    ])
    const emailOf = new Map(users.docs.map((u) => [String(u.id), u.email]))
    for (const profile of profiles.docs) {
      const userId = relationId(profile.user)
      const email = userId ? emailOf.get(userId) : undefined
      const obec = relationId(profile.municipality)
      if (!userId || !email || !obec) continue
      if (profile.lastTipsSentAt && new Date(profile.lastTipsSentAt).getTime() > dueBefore) continue
      recipients.push({
        userId,
        email,
        obec,
        interests: (profile.interests ?? []).flatMap((i) => relationId(i) ?? []),
        lastEventIds: Array.isArray(profile.lastTipsEventIds) ? profile.lastTipsEventIds.map(String) : [],
      })
    }
  }
  return recipients
}

/** The obec's events of the window anyone can still sign up for. */
async function obecEvents(payload: Payload, obecId: string, now: Date): Promise<TipEvent[]> {
  const from = pragueStartOfDay(now, 1)
  const to = pragueStartOfDay(now, 1 + TIPS_WINDOW_DAYS)
  const events = await payload.find({
    collection: 'events',
    where: {
      and: [
        { municipality: { equals: obecId } },
        { isDraft: { not_equals: true } },
        { deletedAt: { exists: false } },
        // `full` is out: nobody can sign up any more.
        { status: { equals: 'active' } },
        { dateTime: { greater_than_equal: from.toISOString() } },
        { dateTime: { less_than: to.toISOString() } },
      ],
    },
    select: { title: true, dateTime: true, locationText: true, categories: true, organizer: true, coOrganizers: true, capacity: true },
    sort: 'dateTime',
    depth: 0,
    pagination: false,
    overrideAccess: true,
  })
  if (events.docs.length === 0) return []

  // Participants approved per event — volunteers don't take places (PARTICIPANTS_ONLY, Registrations.ts).
  const { rows } = await payload.db.drizzle.execute<{ event_id: number; n: string }>(sql`
    SELECT event_id, COUNT(*) AS n
    FROM registrations
    WHERE event_id IN (${sql.join(
      events.docs.map((e) => sql`${e.id}`),
      sql`, `,
    )})
      AND status = 'approved'
      AND deleted_at IS NULL
      AND role IS DISTINCT FROM 'volunteer'
    GROUP BY event_id
  `)
  const approved = new Map(rows.map((r) => [String(r.event_id), Number(r.n)]))

  return events.docs.map((e) => ({
    id: String(e.id),
    title: e.title,
    dateTime: e.dateTime,
    locationText: e.locationText,
    categoryIds: (e.categories ?? []).flatMap((c) => relationId(c) ?? []),
    teamIds: [relationId(e.organizer), ...(e.coOrganizers ?? []).map(relationId)].filter((id): id is string => Boolean(id)),
    capacity: e.capacity,
    approved: approved.get(String(e.id)) ?? 0,
  }))
}

/** Which of `eventIds` each of `userIds` is on already (pending or approved, any role). */
async function registrationsOf(payload: Payload, userIds: string[], eventIds: string[]): Promise<Map<string, Set<string>>> {
  const byUser = new Map<string, Set<string>>()
  for (const ids of chunked(userIds, IN_CHUNK)) {
    const registrations = await payload.find({
      collection: 'registrations',
      where: {
        and: [
          { user: { in: ids } },
          { event: { in: eventIds } },
          { status: { in: ['pending', 'approved'] } },
          { deletedAt: { exists: false } },
        ],
      },
      select: { user: true, event: true },
      depth: 0,
      pagination: false,
      overrideAccess: true,
    })
    for (const r of registrations.docs) {
      const userId = relationId(r.user)
      const eventId = relationId(r.event)
      if (!userId || !eventId) continue
      if (!byUser.has(userId)) byUser.set(userId, new Set())
      byUser.get(userId)!.add(eventId)
    }
  }
  return byUser
}

/**
 * The weekly run: every due reader's e-mail, obec by obec (one query for an obec's events, then each
 * reader's pick in memory), sent as batches behind the e-mails meant for one person (BULK_PRIORITY).
 * Retry-safe: each person's copy is keyed `tips-<yyyy-ww>-email-<userId>` (the batch job ids and the
 * sent-markers), so a rerun of the same week sends nobody a second one; what was sent is written to
 * the profiles only once it is queued.
 */
export type PlannedTip = { to: string; obec: string; subject: string; events: string[] }

export async function sendEventTipsDigest(
  payload: Payload,
  now: Date = new Date(),
  { dryRun = false }: { dryRun?: boolean } = {},
): Promise<EventTipsDigestJobResult & { planned: PlannedTip[] }> {
  const result: EventTipsDigestJobResult & { planned: PlannedTip[] } = {
    candidates: 0,
    emails: 0,
    nothingToSend: 0,
    obecInactive: 0,
    planned: [],
  }
  const recipients = await dueRecipients(payload, now)
  result.candidates = recipients.length
  if (recipients.length === 0) return result

  const categoryDocs = await payload.find({
    collection: 'event-categories',
    select: { name: true, color: true },
    depth: 0,
    pagination: false,
    overrideAccess: true,
  })
  const categories = new Map(categoryDocs.docs.map((c) => [String(c.id), { name: c.name, color: c.color }]))
  const prefix = tipsJobIdPrefix(now)

  const byObec = new Map<string, Recipient[]>()
  for (const r of recipients) {
    if (!byObec.has(r.obec)) byObec.set(r.obec, [])
    byObec.get(r.obec)!.push(r)
  }

  for (const [obecId, readers] of byObec) {
    const obec = await payload
      .findByID({ collection: 'municipalities', id: obecId, select: { name: true, billingStatus: true }, depth: 0, overrideAccess: true })
      .catch(() => null)
    // An obec that didn't pay (read-only, or its contract ended) gets no newsletter (decided 1. 12. 2026).
    if (!obec || isReadOnly(obec.billingStatus)) {
      result.obecInactive += readers.length
      continue
    }
    const events = await obecEvents(payload, obecId, now)
    if (events.length === 0) {
      result.nothingToSend += readers.length
      continue
    }
    const registered = await registrationsOf(
      payload,
      readers.map((r) => r.userId),
      events.map((e) => e.id),
    )

    const outgoing: {
      id: string
      to: string
      subject: string
      body: string
      headers: Record<string, string>
      eventIds: string[]
      titles: string[]
    }[] = []
    for (const reader of readers) {
      const selection = pickTips(events, {
        userId: reader.userId,
        interests: reader.interests,
        lastEventIds: reader.lastEventIds,
        registeredEventIds: registered.get(reader.userId) ?? new Set(),
      })
      const email = tipsEmail(selection, { obec: obec.name, userId: reader.userId, interests: reader.interests, categories })
      if (!email) {
        result.nothingToSend++
        continue
      }
      outgoing.push({
        id: reader.userId,
        to: reader.email,
        ...email,
        eventIds: [...selection.main, ...selection.more].map((e) => e.id),
        titles: [...selection.main, ...selection.more].map((e) => e.title),
      })
    }
    if (outgoing.length === 0) continue
    // A dry run (scripts/event-tips.ts) only says who would get what: nothing queued, nothing remembered.
    if (dryRun) {
      result.emails += outgoing.length
      result.planned.push(...outgoing.map(({ to, subject, titles }) => ({ to, obec: obec.name, subject, events: titles })))
      continue
    }

    const batches = planEmailBatches(
      outgoing.map(({ id, to, subject, body, headers }) => ({ id, to, subject, body, headers })),
      // Each recipient carries their own; this is only what a batch without one would fall back to.
      { subject: 'Tipy na akce', body: '' },
      prefix,
    )
    for (const slice of chunked(batches)) {
      await enqueueEmailBatches(
        slice.map(({ data, jobId }) => ({ data, options: { ...(jobId ? { jobId } : {}), priority: BULK_PRIORITY } })),
      )
    }
    result.emails += outgoing.length

    // Straight to the database: the profile's hooks (phone uniqueness, onboarding rules) are about
    // what its owner edits, not this bookkeeping.
    const sentAt = now.toISOString()
    for (const { id, eventIds } of outgoing) {
      await payload.db.updateMany({
        collection: 'profiles',
        where: { user: { equals: id } },
        data: { lastTipsSentAt: sentAt, lastTipsEventIds: eventIds },
      })
    }
  }

  const { planned: _planned, ...counts } = result
  logger.info(dryRun ? 'Event tips digest dry run' : 'Event tips digest sent', {
    event: dryRun ? 'notifications.event_tips_dry_run' : 'notifications.event_tips_sent',
    week: tipsWeekKey(now),
    ...counts,
  })
  return result
}

