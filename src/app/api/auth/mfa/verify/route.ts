import { NextResponse } from 'next/server'
import { z } from 'zod'
import { parseJsonBody } from '@/lib/api/body'
import { getPayload } from 'payload'

import config from '@payload-config'
import { writeAuditLog } from '@/collections/shared/auditLog'
import { checkSecondFactor, needsSecondFactor, readMfaRow } from '@/lib/auth/admin-mfa'
import { buildPayloadTokenCookie } from '@/lib/auth/session-cookie'
import { MFA_CHALLENGE_COOKIE, mfaChallengeMatches, accountStamp, readMfaChallenge } from '@/lib/auth/totp'
import { logger } from '@/lib/logger'
import { correlationIdFromHeaders } from '@/lib/logger/correlation'

/**
 * POST `{ code, challenge? }` — the second step of an admin's sign-in (lib/auth/admin-mfa). The
 * challenge comes from the refused password login (in the body) or from the Google callback (the
 * cookie). A code from the authenticator app or a recovery code opens the session; wrong ones count
 * against the account like wrong passwords. Per-address limit: src/proxy.ts (PROXY_RATE_LIMITS).
 */

const EXPIRED = 'Přihlášení vypršelo. Přihlaste se prosím znovu.'

function readCookie(header: string | null, name: string): string | null {
  const part = header?.split(';').map((p) => p.trim()).find((p) => p.startsWith(`${name}=`))
  return part ? part.slice(name.length + 1) : null
}

function clearChallenge(response: NextResponse) {
  response.cookies.set(MFA_CHALLENGE_COOKIE, '', { httpOnly: true, sameSite: 'lax', path: '/api/auth/mfa', maxAge: 0 })
  return response
}

const verifyBodySchema = z
  .object({
    code: z.string().catch('').transform((code) => code.slice(0, 64)),
    challenge: z.string().max(4096).optional().catch(undefined),
  })
  .catch({ code: '', challenge: undefined })

export async function POST(request: Request) {
  const correlationId = correlationIdFromHeaders(request.headers)
  // Lenient on purpose: an unusable body is a missing code, and the challenge falls back to the cookie.
  const parsed = await parseJsonBody(request, verifyBodySchema, { allowEmpty: true })
  const { code, challenge: sentChallenge } = parsed.ok ? parsed.data : { code: '', challenge: undefined }
  const token = sentChallenge ?? readCookie(request.headers.get('cookie'), MFA_CHALLENGE_COOKIE)

  const challenge = readMfaChallenge(token)
  if (!challenge) return clearChallenge(NextResponse.json({ error: EXPIRED, expired: true }, { status: 401 }))

  const payload = await getPayload({ config })
  const row = await readMfaRow(payload, challenge.userId)
  if (!needsSecondFactor(row) || row.anonymizedAt || !mfaChallengeMatches(challenge, accountStamp(row))) {
    return clearChallenge(NextResponse.json({ error: EXPIRED, expired: true }, { status: 401 }))
  }
  if (!code) return NextResponse.json({ error: 'Zadejte kód z ověřovací aplikace.' }, { status: 400 })

  const result = await checkSecondFactor(payload, row, code)
  if (!result.ok) {
    logger.audit(
      result.locked ? 'Second factor refused — account locked' : 'Second factor failed',
      { event: 'auth.mfa_failed', outcome: 'failure', locked: result.locked, userId: row.id, correlationId },
      'warn',
    )
    if (result.locked) {
      logger.audit('Superadmin account locked', { event: 'auth.superadmin_locked', outcome: 'failure', userId: row.id, correlationId }, 'warn')
    }
    return NextResponse.json(
      { error: result.locked ? 'Příliš mnoho chybných pokusů. Účet je na 10 minut zamčený.' : 'Kód nesouhlasí. Zkuste to znovu.' },
      { status: result.locked ? 423 : 400 },
    )
  }

  const response = clearChallenge(
    NextResponse.json(
      { ok: true, usedRecoveryCode: result.usedRecoveryCode, recoveryCodesLeft: result.recoveryCodesLeft },
      { headers: { 'Cache-Control': 'no-store' } },
    ),
  )
  response.headers.append('Set-Cookie', await buildPayloadTokenCookie(payload, row))

  writeAuditLog(payload, {
    action: 'users.login',
    actor: row.id,
    targetCollection: 'users',
    targetId: row.id,
    metadata: { secondFactor: result.usedRecoveryCode ? 'recovery-code' : 'totp', recoveryCodesLeft: result.recoveryCodesLeft },
    source: { headers: request.headers },
  })
  logger.audit('Login succeeded with the second factor', {
    event: 'auth.mfa_succeeded',
    userId: row.id,
    usedRecoveryCode: result.usedRecoveryCode,
    recoveryCodesLeft: result.recoveryCodesLeft,
    correlationId,
  })
  return response
}
