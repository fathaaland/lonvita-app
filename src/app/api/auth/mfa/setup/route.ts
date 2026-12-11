import { NextResponse } from 'next/server'
import { z } from 'zod'
import { parseJsonBody } from '@/lib/api/body'
import { getPayload } from 'payload'
import QRCode from 'qrcode'

import config from '@payload-config'
import { checkSecondFactor, isPlatformAdmin, readMfaRow } from '@/lib/auth/admin-mfa'
import { authUser } from '@/lib/auth/request-user'
import { encryptTotpSecret, generateTotpSecret, totpUri } from '@/lib/auth/totp'
import { logger } from '@/lib/logger'
import { correlationIdFromHeaders } from '@/lib/logger/correlation'

/**
 * Setting up the second factor of a platform admin (lib/auth/admin-mfa).
 *
 * GET  → `{ admin, enabled, recoveryCodesLeft }` for the signed-in account.
 * POST → a new secret to scan: `{ secret, uri, qrSvg }`. Kept aside until /enable confirms it with a
 *        code, so a scan that never finished changes nothing. With the factor already on (a new
 *        phone), only for `{ code }` from the current one.
 */

const noStore = { 'Cache-Control': 'no-store' }

export async function GET(request: Request) {
  const payload = await getPayload({ config })
  const { user } = await authUser(payload, request.headers)
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const row = await readMfaRow(payload, user.id)
  const codes = Array.isArray(row?.totpRecoveryCodes) ? row.totpRecoveryCodes.length : 0
  return NextResponse.json(
    { admin: isPlatformAdmin(row), enabled: Boolean(row?.totpEnabledAt), recoveryCodesLeft: row?.totpEnabledAt ? codes : 0 },
    { headers: noStore },
  )
}

export async function POST(request: Request) {
  const payload = await getPayload({ config })
  const { user } = await authUser(payload, request.headers)
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const row = await readMfaRow(payload, user.id)
  if (!row || !isPlatformAdmin(row)) {
    return NextResponse.json({ error: 'Dvoufázové ověření se nastavuje jen u účtu správce platformy.' }, { status: 403 })
  }

  if (row.totpEnabledAt) {
    const parsed = await parseJsonBody(request, z.object({ code: z.string().max(64).catch('') }).catch({ code: '' }), { allowEmpty: true })
    const code = parsed.ok ? parsed.data.code : ''
    const checked = code ? await checkSecondFactor(payload, row, code) : { ok: false as const, locked: false }
    if (!checked.ok) {
      return NextResponse.json(
        {
          error: checked.locked
            ? 'Příliš mnoho chybných pokusů. Zkuste to znovu za 10 minut.'
            : 'Pro nový telefon zadejte nejdřív kód ze současné ověřovací aplikace.',
        },
        { status: 403 },
      )
    }
  }

  const secret = generateTotpSecret()
  await payload.db.updateOne({
    collection: 'users',
    id: row.id,
    data: { totpPendingSecret: encryptTotpSecret(secret), updatedAt: null },
    returning: false,
  })
  const uri = totpUri(secret, row.email)
  const qrSvg = await QRCode.toString(uri, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' })

  logger.audit('Second factor setup started', {
    event: 'auth.mfa_setup_started',
    userId: row.id,
    replacing: Boolean(row.totpEnabledAt),
    correlationId: correlationIdFromHeaders(request.headers),
  })
  return NextResponse.json({ secret, uri, qrSvg }, { headers: noStore })
}
