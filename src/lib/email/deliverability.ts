import type { Payload } from 'payload'
import type { WebhookEventPayload } from 'resend'

import { revokeMarketingConsent } from '@/lib/email/unsubscribe'
import { logger } from '@/lib/logger'

/**
 * Whether an account's address still takes e-mail, as Resend tells us (POST /api/webhooks/resend).
 * Resend keeps a suppression list: an address that refused a message for good, or whose owner marked
 * one as spam, goes on it and gets nothing more from us — a cancellation included — while every send
 * still looks accepted. `users.emailUndeliverableAt` mirrors that list, so the person can be told.
 */

export type DeliverabilityChange = {
  email: string
  deliverable: boolean
  /** They marked an e-mail as spam — which is also a no to the newsletter. */
  complained: boolean
  at: string
}

/** What an event says about one address; null = nothing we act on. */
export function deliverabilityChangeOf(event: WebhookEventPayload): DeliverabilityChange | null {
  switch (event.type) {
    case 'suppression.added':
      return {
        email: event.data.email,
        deliverable: false,
        complained: event.data.origin === 'complaint',
        at: event.created_at,
      }
    case 'suppression.removed':
      return { email: event.data.email, deliverable: true, complained: false, at: event.created_at }
    case 'email.suppressed':
      // On the list since before the account existed (or before this webhook did): nothing is added,
      // only the send is dropped. With more recipients there's no telling whose address it was.
      if (event.data.to.length !== 1) return null
      return { email: event.data.to[0], deliverable: false, complained: false, at: event.created_at }
    default:
      return null
  }
}

/** Writes the change on the account with that address, if there is one. Idempotent — Resend repeats
 * an event it got no answer to. */
export async function applyDeliverabilityChange(payload: Payload, change: DeliverabilityChange): Promise<void> {
  const { docs } = await payload.find({
    collection: 'users',
    where: { email: { equals: change.email.trim().toLowerCase() } },
    depth: 0,
    limit: 1,
    overrideAccess: true,
  })
  const user = docs[0]
  if (!user) return

  if (change.complained) await revokeMarketingConsent(payload, user.id)

  const since = user.emailUndeliverableAt ? new Date(user.emailUndeliverableAt).getTime() : null
  // The first time counts; and a removal that arrives late says nothing about a newer refusal.
  if (change.deliverable ? since === null || since > new Date(change.at).getTime() : since !== null) return

  // Straight on the row: a whole-document update could overwrite a session opened meanwhile.
  await payload.db.updateOne({
    collection: 'users',
    id: user.id,
    data: { emailUndeliverableAt: change.deliverable ? null : new Date(change.at).toISOString() },
  })
  logger.info(change.deliverable ? 'E-mail address deliverable again' : 'E-mail address undeliverable', {
    event: change.deliverable ? 'email.address_restored' : 'email.address_undeliverable',
    userId: user.id,
    complained: change.complained,
  })
}
