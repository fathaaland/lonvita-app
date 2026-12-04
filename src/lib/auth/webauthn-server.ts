import { createHash } from 'node:crypto'

import { getAppUrl } from '@/lib/auth/app-url'

/**
 * Relying-party settings shared by the passkey routes. The RP ID is the registrable domain the
 * passkey is bound to; iOS proves the app owns it through an Associated Domain, Android through
 * Digital Asset Links. Both have to be served from `/.well-known/` in production.
 */
export type WebAuthnConfig = {
  rpID: string
  rpName: string
  /** Every origin a ceremony may legitimately come from — web, and the native app's own origin. */
  expectedOrigins: string[]
}

const splitOrigins = (value: string | undefined): string[] =>
  (value ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean)

export function getWebAuthnConfig(request: Request): WebAuthnConfig {
  const appUrl = getAppUrl(request)
  const url = new URL(appUrl)
  const rpID = process.env.WEBAUTHN_RP_ID?.trim() || url.hostname
  const appOrigin = url.origin

  // React Native's Credential Manager reports `android:apk-key-hash:<sha256>` as the origin, not
  // the website's. It is configured explicitly (WEBAUTHN_ALLOWED_ORIGINS) once the signing
  // certificate is known; a localhost dev origin is accepted automatically.
  const configured = splitOrigins(process.env.WEBAUTHN_ALLOWED_ORIGINS)
  const localhostOrigins =
    process.env.NODE_ENV === 'production'
      ? []
      : ['http://localhost:3000', 'http://127.0.0.1:3000', 'http://localhost:8081']

  return {
    rpID,
    rpName: 'Lonvita',
    expectedOrigins: [...new Set([appOrigin, ...configured, ...localhostOrigins])],
  }
}

/** A stable, opaque WebAuthn user handle. Not the e-mail and not the numeric id in the clear — the
 * authenticator stores it next to the passkey, so it must not become a second copy of the account. */
export const webAuthnUserHandle = (userId: number | string): Uint8Array =>
  createHash('sha256').update(`lonvita:user:${userId}`).digest()

export const toBase64Url = (value: Uint8Array): string => Buffer.from(value).toString('base64url')

export const fromBase64Url = (value: string): Uint8Array => new Uint8Array(Buffer.from(value, 'base64url'))

/** Payload stores `transports` as text; parsing never gets to take a login down. */
export const parseTransports = (value: unknown): string[] => {
  if (typeof value !== 'string' || !value) return []
  try {
    const parsed = JSON.parse(value)
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return []
  }
}
