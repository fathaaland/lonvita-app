import { sql } from '@payloadcms/db-postgres'
import { z } from 'zod'
import { parseJsonBody } from '@/lib/api/body'
import { NextResponse } from 'next/server'
import { getPayload } from 'payload'

import config from '@payload-config'
import { writeAuditLog } from '@/collections/shared/auditLog'
import { isPlatformAdmin, readMfaRow } from '@/lib/auth/admin-mfa'
import { authUser } from '@/lib/auth/request-user'
import { decryptTotpSecret, generateRecoveryCodes, hashRecoveryCode, verifyTotp } from '@/lib/auth/totp'
import { logger } from '@/lib/logger'
import { correlationIdFromHeaders } from '@/lib/logger/correlation'
import { consumeRateLimit } from '@/lib/security/rate-limit'

/**
 * POST `{ code }` — confirms the secret from /setup with a code from the app and turns the second
 * factor on. Answers the recovery codes, shown this once (only their hashes are kept). Every other
 * session of the account ends: whatever signed in with the password alone is out.
 */

const LIMIT = { max: 10, windowSeconds: 15 * 60 }

export async function POST(request: Request) {
  const payload = await getPayload({ config })
  const { user } = await authUser(payload, request.headers)
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const row = await readMfaRow(payload, user.id)
  if (!row || !isPlatformAdmin(row)) {
    return NextResponse.json({ error: 'Dvoufázové ověření se nastavuje jen u účtu správce platformy.' }, { status: 403 })
  }

  const limit = await consumeRateLimit({ namespace: 'mfa:enable:user', identifier: String(row.id), ...LIMIT, failureMode: 'deny' })
  if (!limit.allowed) {
    return NextResponse.json(
      { error: 'Příliš mnoho pokusů. Zkuste to znovu později.' },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfter) } },
    )
  }

  const pending = row.totpPendingSecret ? decryptTotpSecret(row.totpPendingSecret) : null
  if (!pending) {
    return NextResponse.json({ error: 'Nejdřív si nechte zobrazit nový QR kód.' }, { status: 409 })
  }
  const parsed = await parseJsonBody(request, z.object({ code: z.string().max(64).catch('') }).catch({ code: '' }), { allowEmpty: true })
  const code = parsed.ok ? parsed.data.code : ''
  const step = code ? verifyTotp(pending, code, null) : null
  if (step === null) {
    return NextResponse.json({ error: 'Kód nesouhlasí. Zkontrolujte čas v telefonu a zkuste to znovu.' }, { status: 400 })
  }

  const recoveryCodes = generateRecoveryCodes()
  const sid = (user as { _sid?: string })._sid
  const sessions = ((row as { sessions?: { id: string }[] | null }).sessions ?? []).filter((s) => s.id === sid)
  // Straight on the row: Payload's updateOne turns a json column into an upsert that trips over the
  // NOT NULL columns it leaves out. Only the secret this account confirmed gets switched on.
  const switched = await payload.db.drizzle.execute(sql`
    UPDATE "users" SET
      "totp_secret" = "totp_pending_secret",
      "totp_pending_secret" = NULL,
      "totp_enabled_at" = now(),
      "totp_last_step" = ${step},
      "totp_recovery_codes" = ${JSON.stringify(recoveryCodes.map(hashRecoveryCode))}::jsonb
    WHERE "id" = ${row.id} AND "totp_pending_secret" = ${row.totpPendingSecret}
    RETURNING "id"`)
  if (switched.rows.length === 0) {
    return NextResponse.json({ error: 'Nastavení se mezitím změnilo. Nechte si zobrazit nový QR kód.' }, { status: 409 })
  }
  await payload.db.updateOne({ collection: 'users', id: row.id, data: { sessions, updatedAt: null }, returning: false })

  writeAuditLog(payload, {
    action: row.totpEnabledAt ? 'users.mfa-replaced' : 'users.mfa-enabled',
    actor: row.id,
    targetCollection: 'users',
    targetId: row.id,
    source: { headers: request.headers },
  })
  logger.audit(
    'Second factor turned on',
    { event: 'auth.mfa_enabled', userId: row.id, replacing: Boolean(row.totpEnabledAt), correlationId: correlationIdFromHeaders(request.headers) },
    'warn',
  )
  return NextResponse.json({ ok: true, recoveryCodes }, { headers: { 'Cache-Control': 'no-store' } })
}
