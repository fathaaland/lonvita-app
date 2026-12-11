import { sql } from '@payloadcms/db-postgres'
import type { Payload } from 'payload'

import { organizationOfObec } from '@/lib/billing/attribution'
import { logger, serializeError } from '@/lib/logger'
import type { EmailUsageTag } from '@/lib/queue/contracts'
import { relationNumber } from '@/lib/relations'

/**
 * E-mails about an obec's events on its ledger (EmailUsage) — what its overview shows of who mails how
 * much: cancellations, changes, the organizers' messages, reminders, feedback requests. Written by the
 * worker once Resend took them; `dedupKey` makes a retried job count once. The organization is kept
 * only when it belongs to the obec (lib/billing/attribution). Never throws: a send that went out must
 * not be retried (and the people mailed twice) because its record failed — it's logged instead.
 */
export async function recordEmailUsage(
  payload: Payload,
  tag: EmailUsageTag,
  recipients: number,
  dedupKey: string,
): Promise<void> {
  if (recipients <= 0) return
  try {
    const organizationId = await organizationOfObec(payload, tag.organizationId, tag.municipalityId)
    await payload.db.drizzle.execute(sql`
      INSERT INTO email_usage (municipality_id, organization_id, event_id, kind, recipients, dedup_key)
      SELECT ${tag.municipalityId}, ${organizationId}, ${tag.eventId ?? null}, ${tag.kind}::enum_email_usage_kind, ${recipients}, ${dedupKey}
      WHERE EXISTS (SELECT 1 FROM municipalities WHERE id = ${tag.municipalityId})
      ON CONFLICT (dedup_key) DO NOTHING
    `)
  } catch (error) {
    logger.error('E-mail usage not recorded', {
      event: 'email.usage_record_failed',
      municipalityId: tag.municipalityId,
      kind: tag.kind,
      ...serializeError(error),
    })
  }
}

/** The tag of an e-mail about `event` — none when the event has no obec (it can't be counted). */
export function emailUsageOfEvent(
  event: { id: number | string; municipality?: unknown; organization?: unknown },
  kind: EmailUsageTag['kind'],
): EmailUsageTag | undefined {
  const municipalityId = relationNumber(event.municipality)
  if (municipalityId === null) return undefined
  return { municipalityId, organizationId: relationNumber(event.organization), eventId: Number(event.id), kind }
}
