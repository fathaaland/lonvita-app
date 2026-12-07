import type { Payload, PayloadRequest } from 'payload'
import { isUnlimitedCapacity } from '@/lib/capacity'
import { loadEmailEvent } from '@/lib/email/event'
import { composeEmail } from '@/lib/email/layout'
import { logger, serializeError } from '@/lib/logger'
import { Redis } from 'ioredis'

import { enqueueRegistrationDigest } from '@/lib/queue/queues'
import { queueConnectionOptions } from '@/lib/valkey/client'

/**
 * "Nová přihláška" e-mails to an event's team, batched only during a rush. The in-app notification
 * always goes out at once, and so does the e-mail about the first sign-up a recipient hears of: an
 * organizer acts on it straight away (approves, rejects, cancels the event) — a digest held back for
 * ten minutes would by then have dropped that registration and sent nothing at all. Whatever follows
 * within the next ten minutes waits for the window to close and goes as one list — so a popular event
 * opening its registration sends its organizer one e-mail every ten minutes, not hundreds (and
 * doesn't eat the Resend rate the cancellations and password resets need).
 *
 * The registrations' hook decides who hears of a registration and how it's described (it knows the
 * context — a seed, an accepted invitation — and the registrant's reliability), and leaves that
 * here in Redis: per window and recipient a list of entries. One job per event and window (its job
 * id dedups the adds) reads them after the window, drops the registrations no longer active and
 * sends each recipient one e-mail.
 */

export const REGISTRATION_DIGEST_WINDOW_MS = 10 * 60_000
/** After the window closes, so the last registrations of it have committed. */
const DIGEST_GRACE_MS = 30_000
/** Long past the job's run, in case the worker was down for a while. */
const KEY_TTL_SECONDS = 2 * 24 * 60 * 60

export type DigestEntry = {
  registrationId: number | string
  /** "Jana Nováková (jana@example.cz)" */
  who: string
  /** Waiting for this recipient's approval — and why, when it's their no-shows. */
  awaiting?: string
}

let redis: Redis | undefined
/** Its own connection with a command timeout — a registration must not hang on Redis. */
const getClient = (): Redis => {
  if (!redis) {
    redis = new Redis({ ...queueConnectionOptions, lazyConnect: false, maxRetriesPerRequest: 1, commandTimeout: 2_000 })
    redis.on('error', () => undefined)
  }
  return redis
}

export const windowStartOf = (at: number): number =>
  Math.floor(at / REGISTRATION_DIGEST_WINDOW_MS) * REGISTRATION_DIGEST_WINDOW_MS

const recipientsKey = (eventId: number | string, windowStart: number) =>
  `lonvita:reg-digest:${eventId}:${windowStart}`
const entriesKey = (eventId: number | string, windowStart: number, recipientId: string) =>
  `${recipientsKey(eventId, windowStart)}:${recipientId}`

/** Set when a recipient is e-mailed at once — until it expires, their next sign-ups go to the digest. */
const recentlyMailedKey = (eventId: number | string, recipientId: string) =>
  `lonvita:reg-digest-mailed:${eventId}:${recipientId}`

export const registrationDigestJobId = (eventId: number | string, windowStart: number) =>
  `registration-digest-${eventId}-${windowStart}`

/**
 * Splits the recipients of a sign-up: those not e-mailed about this event in the last window are
 * returned, for the caller to e-mail at once; the rest get the entry filed in the window's digest,
 * whose job is queued. Null when that couldn't be done (Redis down) — the caller then e-mails
 * everyone at once, the old way.
 */
export async function addToRegistrationDigest(
  eventId: number | string,
  recipientIds: string[],
  entry: DigestEntry,
  now = Date.now(),
): Promise<string[] | null> {
  if (recipientIds.length === 0) return []
  const windowStart = windowStartOf(now)
  try {
    const client = getClient()
    const claims = await client
      .multi(recipientIds.map((id) => ['set', recentlyMailedKey(eventId, id), '1', 'PX', String(REGISTRATION_DIGEST_WINDOW_MS), 'NX']))
      .exec()
    if (!claims || claims.some(([error]) => error)) throw new Error('Redis rejected the digest claim')
    const atOnce = recipientIds.filter((_, i) => claims[i][1] === 'OK')
    const later = recipientIds.filter((_, i) => claims[i][1] !== 'OK')
    if (later.length === 0) return atOnce

    const multi = client.multi()
    for (const recipientId of later) {
      const key = entriesKey(eventId, windowStart, recipientId)
      multi.rpush(key, JSON.stringify(entry)).expire(key, KEY_TTL_SECONDS)
    }
    multi.sadd(recipientsKey(eventId, windowStart), ...later).expire(recipientsKey(eventId, windowStart), KEY_TTL_SECONDS)
    const results = await multi.exec()
    if (!results || results.some(([error]) => error)) throw new Error('Redis rejected the digest entry')

    await enqueueRegistrationDigest(
      { eventId, windowStart },
      {
        jobId: registrationDigestJobId(eventId, windowStart),
        delay: Math.max(0, windowStart + REGISTRATION_DIGEST_WINDOW_MS + DIGEST_GRACE_MS - now),
      },
    )
    return atOnce
  } catch (error) {
    logger.warn('Registration digest unavailable — e-mailing at once', {
      event: 'notifications.registration_digest_unavailable',
      eventId,
      ...serializeError(error),
    })
    return null
  }
}

/** What the window holds, per recipient. */
export async function readRegistrationDigest(
  eventId: number | string,
  windowStart: number,
): Promise<Map<string, DigestEntry[]>> {
  const client = getClient()
  const recipients = await client.smembers(recipientsKey(eventId, windowStart))
  const byRecipient = new Map<string, DigestEntry[]>()
  for (const recipientId of recipients) {
    const raw = await client.lrange(entriesKey(eventId, windowStart, recipientId), 0, -1)
    const entries = raw.flatMap((item) => {
      try {
        return [JSON.parse(item) as DigestEntry]
      } catch {
        return []
      }
    })
    if (entries.length > 0) byRecipient.set(recipientId, entries)
  }
  return byRecipient
}

export async function clearRegistrationDigest(eventId: number | string, windowStart: number, recipientIds: string[]) {
  const client = getClient()
  await client.del(recipientsKey(eventId, windowStart), ...recipientIds.map((id) => entriesKey(eventId, windowStart, id)))
}

/** Listed by name up to this many; the rest as a count. */
const LISTED = 50

const few = (n: number) => n >= 2 && n <= 4

export type DigestDetails = {
  eventId: number | string
  /** "5. 12. 2026, 14:00" — empty when unknown. */
  when: string
  obec: string
  /** Places taken, and how many there are — no capacity for an event without a limit. */
  taken: number
  capacity: number | null
}

/** The e-mail for one recipient — one registration by name, more of them as a list. */
export function digestEmail(
  eventTitle: string,
  entries: DigestEntry[],
  details: DigestDetails,
): { subject: string; body: string } {
  const [only] = entries
  const single = entries.length === 1
  const listed = entries.slice(0, LISTED)
  const rest = entries.length - listed.length
  const awaiting = entries.filter((e) => e.awaiting).length
  const when = details.when ? ` (${details.when})` : ''
  const occupancy =
    details.capacity === null
      ? `Přihlášeno celkem: ${details.taken}.`
      : `Obsazeno: ${details.taken} z ${details.capacity} míst.`
  const subject = single
    ? only.awaiting
      ? `Přihláška čeká na vaše potvrzení: ${eventTitle}`
      : `Nová přihláška: ${eventTitle}`
    : `${entries.length} ${few(entries.length) ? 'nové přihlášky' : 'nových přihlášek'}: ${eventTitle}`
  return composeEmail(subject, {
    preheader: single
      ? `${only.who} se přihlásil(a).`
      : `Na akci ${few(entries.length) ? 'přibyly' : 'přibylo'} ${entries.length} ${few(entries.length) ? 'přihlášky' : 'přihlášek'}.`,
    footer: { kind: 'settings', obec: details.obec },
    blocks: single
      ? [
          only.awaiting
            ? `na akci ${eventTitle}${when} se přihlásil(a) účastník a přihláška čeká na vaše rozhodnutí:`
            : `na akci ${eventTitle}${when} se přihlásil(a):`,
          only.who,
          occupancy,
          only.awaiting && only.awaiting.trim(),
          only.awaiting && 'Rozhodněte prosím co nejdřív, nejpozději do konce akce.',
          { button: [only.awaiting ? 'Rozhodnout o přihlášce' : 'Zobrazit přihlášené', `/spravovat/${details.eventId}`] },
        ]
      : [
          `na akci ${eventTitle}${when} se za posledních ${REGISTRATION_DIGEST_WINDOW_MS / 60_000} minut ${few(entries.length) ? `přihlásili ${entries.length} lidé` : `přihlásilo ${entries.length} lidí`}:`,
          { list: listed.map((e) => (e.awaiting ? `${e.who} — čeká na vaše potvrzení` : e.who)) },
          rest > 0 && `…a dalších ${rest}.`,
          awaiting > 0 && `${awaiting} z nich čeká na vaše potvrzení. Rozhodněte prosím co nejdřív, nejpozději do konce akce.`,
          occupancy,
          { button: ['Zobrazit přihlášené', `/spravovat/${details.eventId}`] },
        ],
  })
}

/** What the digest says about the event itself, read as it goes out. */
export async function digestDetails(
  payload: Payload,
  event: { id: number | string; title: string; dateTime?: string | null; municipality?: unknown; capacity?: number | null },
  req?: PayloadRequest,
): Promise<DigestDetails> {
  const mail = await loadEmailEvent(payload, event, req)
  const taken = await payload.count({
    collection: 'registrations',
    where: {
      and: [
        { event: { equals: event.id } },
        { status: { equals: 'approved' } },
        { role: { not_equals: 'volunteer' } },
        { deletedAt: { exists: false } },
      ],
    },
    overrideAccess: true,
    req,
  })
  return {
    eventId: event.id,
    when: [mail.date, mail.time].filter(Boolean).join(', '),
    obec: mail.obec,
    taken: taken.totalDocs,
    capacity: event.capacity == null || isUnlimitedCapacity(event.capacity) ? null : event.capacity,
  }
}
