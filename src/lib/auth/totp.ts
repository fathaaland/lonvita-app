import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto'

/**
 * Second factor for platform admins (users.role === 'admin'): a time-based one-time code (RFC 6238 —
 * HMAC-SHA1, 30 s steps, 6 digits, the default every authenticator app speaks) and one-time recovery
 * codes for a lost phone. The secret is stored encrypted with a key derived from PAYLOAD_SECRET, so a
 * database dump alone doesn't hand over the codes. Where it's enforced: lib/auth/admin-mfa.
 */

export const TOTP_STEP_SECONDS = 30
const TOTP_DIGITS = 6
/** One step either way — a phone clock a little off, or a code typed just as it rolled over. */
const TOTP_WINDOW = 1
export const TOTP_ISSUER = 'Lonvita'

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

export function base32Encode(bytes: Uint8Array): string {
  let bits = 0
  let value = 0
  let out = ''
  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31]
  return out
}

export function base32Decode(text: string): Buffer {
  const clean = text.toUpperCase().replace(/[\s=-]/g, '')
  let bits = 0
  let value = 0
  const out: number[] = []
  for (const char of clean) {
    const index = BASE32.indexOf(char)
    if (index < 0) throw new Error('Invalid base32')
    value = (value << 5) | index
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255)
      bits -= 8
    }
  }
  return Buffer.from(out)
}

/** A new secret: 20 random bytes (160 bits, what RFC 4226 recommends), base32 as the apps expect. */
export const generateTotpSecret = (): string => base32Encode(randomBytes(20))

/** The code for one time step. */
export function totpCode(secret: string, step: number): string {
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(step))
  const hmac = createHmac('sha1', base32Decode(secret)).update(counter).digest()
  const offset = hmac[hmac.length - 1]! & 0x0f
  const binary = (hmac.readUInt32BE(offset) & 0x7fffffff) % 10 ** TOTP_DIGITS
  return String(binary).padStart(TOTP_DIGITS, '0')
}

export const currentTotpStep = (now = Date.now()): number => Math.floor(now / 1000 / TOTP_STEP_SECONDS)

/**
 * The time step the code belongs to, or null when it matches none in the window. A step at or before
 * `lastUsedStep` doesn't count: a code seen once (over a shoulder, in a proxy log) can't be replayed.
 */
export function verifyTotp(secret: string, code: string, lastUsedStep: number | null | undefined, now = Date.now()): number | null {
  const digits = code.replace(/\s/g, '')
  if (!/^\d{6}$/.test(digits)) return null
  const current = currentTotpStep(now)
  let matched: number | null = null
  for (let step = current - TOTP_WINDOW; step <= current + TOTP_WINDOW; step++) {
    // Every step is computed and compared, matched or not: the time taken says nothing.
    if (safeEqual(totpCode(secret, step), digits) && matched === null) matched = step
  }
  if (matched === null) return null
  if (typeof lastUsedStep === 'number' && matched <= lastUsedStep) return null
  return matched
}

/** What an authenticator app reads from the QR code (or a tap on a phone). */
export function totpUri(secret: string, accountEmail: string): string {
  const label = encodeURIComponent(`${TOTP_ISSUER}:${accountEmail}`)
  const params = new URLSearchParams({
    secret,
    issuer: TOTP_ISSUER,
    algorithm: 'SHA1',
    digits: String(TOTP_DIGITS),
    period: String(TOTP_STEP_SECONDS),
  })
  return `otpauth://totp/${label}?${params.toString()}`
}

// --- The secret at rest -----------------------------------------------------------------

const secretKey = (purpose: string): Buffer =>
  Buffer.from(hkdfSync('sha256', process.env.PAYLOAD_SECRET!, 'lonvita', purpose, 32))

/** AES-256-GCM, `v1.<iv>.<tag>.<ciphertext>` in base64url. */
export function encryptTotpSecret(secret: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', secretKey('totp-secret'), iv)
  const encrypted = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()])
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), encrypted.toString('base64url')].join('.')
}

export function decryptTotpSecret(stored: string): string | null {
  const [version, iv, tag, data] = stored.split('.')
  if (version !== 'v1' || !iv || !tag || !data) return null
  try {
    const decipher = createDecipheriv('aes-256-gcm', secretKey('totp-secret'), Buffer.from(iv, 'base64url'))
    decipher.setAuthTag(Buffer.from(tag, 'base64url'))
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8')
  } catch {
    return null
  }
}

// --- Recovery codes ----------------------------------------------------------------------

export const RECOVERY_CODE_COUNT = 10

/** Ten codes like `k7m2-x9qp-4tdw`, shown once; only their hashes are kept. */
export function generateRecoveryCodes(): string[] {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789'
  return Array.from({ length: RECOVERY_CODE_COUNT }, () => {
    const bytes = randomBytes(12)
    const chars = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('')
    return `${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`
  })
}

export const normalizeRecoveryCode = (code: string): string => code.toLowerCase().replace(/[^a-z0-9]/g, '')

export const hashRecoveryCode = (code: string): string =>
  createHmac('sha256', secretKey('totp-recovery')).update(normalizeRecoveryCode(code)).digest('hex')

/** The remaining hashes without the one the code matched, or null when it matches none. */
export function consumeRecoveryCode(hashes: readonly string[], code: string): string[] | null {
  const normalized = normalizeRecoveryCode(code)
  if (normalized.length !== 12) return null
  const hash = hashRecoveryCode(normalized)
  const index = hashes.findIndex((h) => safeEqual(h, hash))
  if (index < 0) return null
  return hashes.filter((_, i) => i !== index)
}

// --- The step between the password and the session ----------------------------------------

/** How long the second step may take after the first — enough to find the phone. */
export const SECOND_STEP_WINDOW_MS = 5 * 60 * 1000
export const MFA_CHALLENGE_COOKIE = 'lonvita-mfa-challenge'

/**
 * A signed note "this account passed its first factor at T", handed over instead of a session.
 * Bound to the account's stamp (accountStamp: the stored credential), so a password change in the
 * meantime voids it.
 */
export function signMfaChallenge(userId: number | string, stamp: string, now = Date.now()): string {
  const body = `${userId}.${now + SECOND_STEP_WINDOW_MS}.${randomBytes(9).toString('base64url')}`
  return `${body}.${challengeMac(body, stamp)}`
}

/** The account the challenge was issued to, if it's well-formed and still in time (the MAC is checked by mfaChallengeMatches). */
export function readMfaChallenge(token: string | null | undefined, now = Date.now()): { userId: number; body: string; mac: string } | null {
  if (!token || token.length > 200) return null
  const parts = token.split('.')
  if (parts.length !== 4) return null
  const [id, expires, nonce, mac] = parts as [string, string, string, string]
  const userId = Number(id)
  if (!Number.isSafeInteger(userId) || userId <= 0 || !(Number(expires) > now) || !nonce) return null
  return { userId, body: `${id}.${expires}.${nonce}`, mac }
}

export const mfaChallengeMatches = (challenge: { body: string; mac: string }, stamp: string): boolean =>
  safeEqual(challengeMac(challenge.body, stamp), challenge.mac)

/** HMAC under a key derived from PAYLOAD_SECRET — the stamp goes in as data, never hashed on its own. */
const challengeMac = (body: string, stamp: string): string =>
  createHmac('sha256', secretKey('mfa-challenge')).update(`${body}|${stamp}`).digest('base64url')

/** What a challenge is bound to: the account and its stored credential (empty for a Google-only one). */
export const accountStamp = (user: { id: number | string; hash?: string | null }): string => `${user.id}|${user.hash ?? ''}`

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}
