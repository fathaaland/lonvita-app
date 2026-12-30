import { sql } from '@payloadcms/db-postgres'
import type { Payload } from 'payload'

import { writeAuditLog } from '@/collections/shared/auditLog'
import { sendNotificationToMany } from '@/collections/shared/notify'
import { composeEmail } from '@/lib/email/layout'
import { enqueueOrPark } from '@/lib/outbox'
import { JOB_NAMES } from '@/lib/queue/contracts'

import { RESIDENT_MESSAGES_PER_DAY } from './limits'

import type { ResidentMessage } from '@/payload-types'

/**
 * What the obec writes to everyone who has it as their home obec — in the app, and by e-mail unless
 * they switched that circle off (`obec_message`). The message is kept (resident-messages): the obec
 * sees what it sent, and takes it along in its data export. The sending itself is the worker's
 * (resident-message.processor) — an obec has thousands of residents.
 */

const DAY_MS = 24 * 60 * 60 * 1000
const RECIPIENTS_PER_ROUND = 1000

/** Residents with a finished, living account — `afterUserId` pages through them. */
const residentsOf = (municipalityId: number, afterUserId = 0) => sql`
  FROM "profiles" p
  JOIN "users" u ON u.id = p.user_id
  WHERE p.municipality_id = ${municipalityId}
    AND p.deleted_at IS NULL
    AND p.onboarding_completed = true
    AND u.anonymized_at IS NULL
    AND u.id > ${afterUserId}`

export async function countResidents(payload: Payload, municipalityId: number): Promise<number> {
  const { rows } = await payload.db.drizzle.execute(sql`SELECT count(DISTINCT u.id)::int AS n ${residentsOf(municipalityId)}`)
  return Number((rows[0] as { n: number }).n)
}

/** How many more messages the obec may send now. */
export async function residentMessagesLeft(payload: Payload, municipalityId: number, now = new Date()): Promise<number> {
  const { totalDocs } = await payload.count({
    collection: 'resident-messages',
    where: {
      and: [
        { municipality: { equals: municipalityId } },
        { createdAt: { greater_than: new Date(now.getTime() - DAY_MS).toISOString() } },
      ],
    },
    overrideAccess: true,
  })
  return Math.max(0, RESIDENT_MESSAGES_PER_DAY - totalDocs)
}

/** Records the message and hands it to the worker. The caller has checked who writes for the obec. */
export async function createResidentMessage(
  payload: Payload,
  input: { municipalityId: number; sentBy: number; title: string; message: string },
): Promise<ResidentMessage> {
  const row = await payload.create({
    collection: 'resident-messages',
    data: {
      municipality: input.municipalityId,
      sentBy: input.sentBy,
      title: input.title,
      message: input.message,
    },
    depth: 0,
    overrideAccess: true,
  })
  try {
    await enqueueOrPark(payload, {
      // The creation time keeps the id unique across a database reset (ids start over).
      jobId: `resident-message-${row.id}-${new Date(row.createdAt).getTime()}`,
      job: { jobType: JOB_NAMES.RESIDENT_MESSAGE, payload: { messageId: row.id } },
    })
  } catch (error) {
    // Neither the queue nor the outbox took it: it never goes out, so it must not look sent.
    await payload.delete({ collection: 'resident-messages', id: row.id, overrideAccess: true })
    throw error
  }
  writeAuditLog(payload, {
    action: 'resident-messages.send',
    actor: input.sentBy,
    targetCollection: 'resident-messages',
    targetId: row.id,
    municipality: input.municipalityId,
  })
  return row
}

/** Sends a recorded message to every resident; safe to repeat (each copy has its own stable key). */
export async function deliverResidentMessage(payload: Payload, message: ResidentMessage, obec: { id: number; name: string }) {
  const title = `${obec.name}: ${message.title}`
  const email = composeEmail(title, {
    preheader: message.message.slice(0, 90),
    footer: { kind: 'settings', obec: obec.name },
    blocks: [
      `obec ${obec.name} posílá zprávu svým obyvatelům:`,
      { quote: message.message },
      'Na tento e-mail prosím neodpovídejte, obci by se odpověď nedoručila.',
      { button: ['Otevřít v Lonvitě', '/oznameni'] },
    ],
  })

  const sent = { recipients: 0, inApp: 0, emails: 0 }
  let after = 0
  for (;;) {
    const { rows } = await payload.db.drizzle.execute(
      sql`SELECT DISTINCT u.id ${residentsOf(obec.id, after)} ORDER BY u.id LIMIT ${RECIPIENTS_PER_ROUND}`,
    )
    const ids = rows.map((r) => Number((r as { id: number }).id))
    if (ids.length === 0) break
    const round = await sendNotificationToMany(
      payload,
      ids,
      {
        category: 'obec_message',
        title,
        message: message.message,
        link: '/oznameni',
        email,
        emailUsage: { municipalityId: obec.id, kind: 'message' },
      },
      { jobIdPrefix: `resident-message-${message.id}-${new Date(message.createdAt).getTime()}` },
    )
    sent.recipients += ids.length
    sent.inApp += round.inApp
    sent.emails += round.emails
    after = ids[ids.length - 1]
  }
  return sent
}
