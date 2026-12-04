import { SignJWT } from 'jose'

import { openSession } from '@/lib/auth/sessions'

import type { Payload, TypedUser } from 'payload'

/**
 * Mints the same `payload-token` cookie Payload's own login issues, for sign-ins where there is
 * no password to check — the identity came from an OAuth provider instead.
 *
 * `payload.login()` can't be used for those: it always verifies a password, and an OAuth account
 * only has a random placeholder it will never match. Signing the token here is the same thing
 * Payload does internally, against the same secret, so the resulting cookie is indistinguishable
 * from a password login's and is read by the ordinary auth strategy.
 */
export type PayloadToken = {
  token: string
  /** Token lifetime in seconds (Payload's `auth.tokenExpiration`). */
  expiresIn: number
}

/**
 * The same token the cookie carries, minted for a caller that has no cookie jar — the native
 * apps' `Authorization: JWT <token>` (payload-token-jwt). Opening the session here is what makes
 * sign-out and a password reset take effect immediately for both the cookie and the header.
 */
export async function buildPayloadToken(
  payload: Payload,
  user: { id: number | string; email: string },
): Promise<PayloadToken> {
  const collectionConfig = payload.collections['users']?.config
  const tokenExpiration = collectionConfig?.auth?.tokenExpiration ?? 7200

  const sid = await openSession(payload, user as unknown as TypedUser)

  const issuedAt = Math.floor(Date.now() / 1000)
  // `payload.secret` is already the sha256-derived key Payload verifies with — not the raw
  // PAYLOAD_SECRET env value.
  const token = await new SignJWT({ id: user.id, collection: 'users', email: user.email, ...(sid ? { sid } : {}) })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuedAt(issuedAt)
    .setExpirationTime(issuedAt + tokenExpiration)
    .sign(new TextEncoder().encode(payload.secret))

  return { token, expiresIn: tokenExpiration }
}

/** The httpOnly cookie the web app signs in with, built from the same token as the native apps. */
export async function buildPayloadTokenCookie(
  payload: Payload,
  user: { id: number | string; email: string },
): Promise<string> {
  const { token, expiresIn } = await buildPayloadToken(payload, user)
  const cookieName = `${payload.config.cookiePrefix ?? 'payload'}-token`

  return [
    `${cookieName}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${expiresIn}`,
    process.env.NODE_ENV === 'production' ? 'Secure' : '',
  ]
    .filter(Boolean)
    .join('; ')
}
