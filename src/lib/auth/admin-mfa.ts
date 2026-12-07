import { sql } from '@payloadcms/db-postgres'
import { APIError } from 'payload'

import {
  consumeRecoveryCode,
  decryptTotpSecret,
  hashRecoveryCode,
  passwordFingerprint,
  signMfaChallenge,
  verifyTotp,
} from '@/lib/auth/totp'

import type { CollectionBeforeLoginHook, Payload } from 'payload'

/**
 * Two-factor sign-in for platform admins (users.role === 'admin' — the account that opens every obec).
 *
 * - Once an admin has it on (`totpEnabledAt`), neither the password nor Google opens a session: both
 *   hand over a short-lived challenge instead (lib/auth/totp signMfaChallenge), and only
 *   /api/auth/mfa/verify, given a code from the authenticator app or a recovery code, opens one.
 * - Until it's on, the account signs in but acts as an ordinary user (the auth strategy,
 *   payload-token-jwt) — the superadmin pages send it to set it up first. A password alone never
 *   carries platform rights.
 * - Wrong codes count against the account like wrong passwords (loginAttempts → lockUntil).
 */

export type MfaRow = {
  id: number
  email: string
  role?: string | null
  hash?: string | null
  anonymizedAt?: string | null
  loginAttempts?: number | null
  lockUntil?: string | null
  totpEnabledAt?: string | null
  totpSecret?: string | null
  totpPendingSecret?: string | null
  totpLastStep?: number | string | null
  totpRecoveryCodes?: unknown
}

/** The account row as stored — the hidden second-factor fields and the password hash included. */
export async function readMfaRow(payload: Payload, userId: number | string): Promise<MfaRow | null> {
  return (await payload.db.findOne({ collection: 'users', where: { id: { equals: userId } } })) as MfaRow | null
}

export const isPlatformAdmin = (row: Pick<MfaRow, 'role'> | null | undefined): boolean => row?.role === 'admin'

/** Whether signing in as this account needs the second step. */
export const needsSecondFactor = (row: MfaRow | null | undefined): row is MfaRow =>
  Boolean(row && isPlatformAdmin(row) && row.totpEnabledAt && row.totpSecret)

/** `req.context` flag of our own password-reset action, which ends every session right after (no
 * client can set `context`). Payload's REST reset for such an account is refused instead. */
export const PASSWORD_RESET_CONTEXT = 'passwordResetEndsSessions'

export const MFA_REQUIRED_CODE = 'mfa_required'

/** The login's answer for an admin with the second factor on: a right password, no session yet. Its
 * own name keeps it out of Payload's error log (payload.config loggingLevels) — the challenge in its
 * data is no business of a log — and lets the error hook hand that data to the client. */
export class MfaRequiredError extends APIError {
  constructor(challenge: string) {
    super('Zadejte kód z ověřovací aplikace.', 403, { code: MFA_REQUIRED_CODE, challenge }, true)
    this.name = 'MfaRequiredError'
  }
}

/**
 * beforeLogin (Users): the password was right. For an admin with the second factor on, no session —
 * the login (and Payload's reset, which logs in too) is refused with a challenge the second step
 * redeems. Throwing here rolls the session Payload had just opened back with the transaction.
 */
export const requireAdminSecondFactor: CollectionBeforeLoginHook = async ({ req, user }) => {
  if (user?.role !== 'admin') return user
  const row = await readMfaRow(req.payload, user.id)
  if (!needsSecondFactor(row)) return user
  if (req.context?.[PASSWORD_RESET_CONTEXT] === true) return user
  throw new MfaRequiredError(signMfaChallenge(row.id, passwordFingerprint(row)))
}

export type SecondFactorResult = { ok: true; usedRecoveryCode: boolean; recoveryCodesLeft: number } | { ok: false; locked: boolean }

const isLocked = (row: MfaRow, now: number) => Boolean(row.lockUntil && new Date(row.lockUntil).getTime() > now)

/**
 * Checks a code from the app (or a recovery code) for the account and records it: the time step as
 * used, the recovery code as spent, a miss as a failed attempt. A locked account gets nowhere.
 */
export async function checkSecondFactor(payload: Payload, row: MfaRow, input: string, now = Date.now()): Promise<SecondFactorResult> {
  if (isLocked(row, now)) return { ok: false, locked: true }
  const secret = row.totpSecret ? decryptTotpSecret(row.totpSecret) : null
  const codes = Array.isArray(row.totpRecoveryCodes) ? (row.totpRecoveryCodes as unknown[]).filter((c): c is string => typeof c === 'string') : []
  const lastStep = row.totpLastStep == null ? null : Number(row.totpLastStep)

  const db = payload.db.drizzle

  // Recorded in one conditional UPDATE each: two requests with the same code at once — only one wins.
  const step = secret ? verifyTotp(secret, input, lastStep, now) : null
  if (step !== null) {
    const claimed = await db.execute(sql`
      UPDATE "users" SET "totp_last_step" = ${step}, "login_attempts" = 0, "lock_until" = NULL
      WHERE "id" = ${row.id} AND ("totp_last_step" IS NULL OR "totp_last_step" < ${step})
      RETURNING "id"`)
    if (claimed.rows.length > 0) return { ok: true, usedRecoveryCode: false, recoveryCodesLeft: codes.length }
  }

  const remaining = step !== null || /^\d{6}$/.test(input.replace(/\s/g, '')) ? null : consumeRecoveryCode(codes, input)
  if (remaining) {
    const spent = hashRecoveryCode(input)
    const claimed = await db.execute(sql`
      UPDATE "users" SET "totp_recovery_codes" = "totp_recovery_codes" - ${spent}::text, "login_attempts" = 0, "lock_until" = NULL
      WHERE "id" = ${row.id} AND jsonb_exists("totp_recovery_codes", ${spent}::text)
      RETURNING jsonb_array_length("totp_recovery_codes") AS "left"`)
    const left = claimed.rows[0] as { left?: number | string } | undefined
    if (left) return { ok: true, usedRecoveryCode: true, recoveryCodesLeft: Number(left.left) }
  }

  const config = payload.collections.users.config.auth
  const attempts = (row.loginAttempts ?? 0) + 1
  const lock = config.maxLoginAttempts > 0 && attempts >= config.maxLoginAttempts
  await payload.db.updateOne({
    collection: 'users',
    id: row.id,
    data: lock
      ? { loginAttempts: 0, lockUntil: new Date(now + config.lockTime).toISOString(), updatedAt: null }
      : { loginAttempts: attempts, updatedAt: null },
    returning: false,
  })
  return { ok: false, locked: lock }
}
