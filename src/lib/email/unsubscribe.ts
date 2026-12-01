import { createHmac, timingSafeEqual } from 'node:crypto'

import type { Payload } from 'payload'

/**
 * Signing off "Novinky a tipy na akce" from the e-mail itself, without signing in: the link (and the
 * List-Unsubscribe header mail clients turn into their own button) carries the user's id and an HMAC
 * of it under PAYLOAD_SECRET. It never expires — an unsubscribe link in an e-mail from months ago has
 * to work as well as this week's — and it can only do one thing: revoke that person's marketing
 * consent, which they can grant again in their profile.
 */
const PURPOSE = 'marketing-unsubscribe'

const secret = () => {
  const value = process.env.PAYLOAD_SECRET
  if (!value) throw new Error('PAYLOAD_SECRET is not set - cannot sign unsubscribe links')
  return value
}

export const unsubscribeToken = (userId: number | string): string =>
  createHmac('sha256', secret()).update(`${PURPOSE}:${userId}`).digest('base64url').slice(0, 32)

export function verifyUnsubscribeToken(userId: string | null, token: string | null): userId is string {
  if (!userId || !/^\d+$/.test(userId) || !token) return false
  const expected = Buffer.from(unsubscribeToken(userId))
  const given = Buffer.from(token)
  return expected.length === given.length && timingSafeEqual(expected, given)
}

export const UNSUBSCRIBE_PATH = '/api/account/unsubscribe'

export const unsubscribeUrl = (userId: number | string): string =>
  `${process.env.NEXT_PUBLIC_APP_URL ?? ''}${UNSUBSCRIBE_PATH}?u=${encodeURIComponent(String(userId))}&t=${unsubscribeToken(userId)}`

/** RFC 2369 + RFC 8058: Gmail and others show their own "Odhlásit" and POST to the link in one click. */
export const listUnsubscribeHeaders = (userId: number | string): Record<string, string> => ({
  'List-Unsubscribe': `<${unsubscribeUrl(userId)}>`,
  'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
})

/** Revokes the user's active marketing consent(s); how many there were. Idempotent. */
export async function revokeMarketingConsent(payload: Payload, userId: number | string): Promise<number> {
  const active = await payload.find({
    collection: 'consents',
    where: {
      and: [{ user: { equals: userId } }, { type: { equals: 'marketing' } }, { revokedAt: { exists: false } }],
    },
    depth: 0,
    pagination: false,
    overrideAccess: true,
  })
  const revokedAt = new Date().toISOString()
  for (const consent of active.docs) {
    await payload.update({ collection: 'consents', id: consent.id, data: { revokedAt }, overrideAccess: true })
  }
  return active.docs.length
}
