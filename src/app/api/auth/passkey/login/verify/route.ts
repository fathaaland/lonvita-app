import { NextResponse } from 'next/server'
import { getPayload } from 'payload'
import { verifyAuthenticationResponse } from '@simplewebauthn/server'

import config from '@payload-config'
import { writeAuditLog } from '@/collections/shared/auditLog'
import { buildPayloadToken } from '@/lib/auth/session-cookie'
import { takeWebAuthnChallenge } from '@/lib/auth/webauthn-challenge'
import {
  fromBase64Url,
  getWebAuthnConfig,
  parseTransports,
} from '@/lib/auth/webauthn-server'

type VerifyBody = {
  challengeId?: string
  response?: Parameters<typeof verifyAuthenticationResponse>[0]['response']
}

type CredentialUser = {
  id: number | string
  email: string
  role?: string | null
  anonymizedAt?: string | null
}

/**
 * POST /api/auth/passkey/login/verify
 * Body: { challengeId, response }
 *
 * Verifies the signed challenge against the stored public key, then mints the same session token a
 * password login gets. A passkey is phishing-resistant and never sends a password (or any
 * biometric data) over the wire.
 */
export async function POST(request: Request) {
  const payload = await getPayload({ config })

  const body = (await request.json().catch(() => ({}))) as VerifyBody
  if (!body.challengeId || !body.response?.id) {
    return NextResponse.json({ error: 'Chybí odpověď zařízení.' }, { status: 400 })
  }

  let challenge
  try {
    challenge = await takeWebAuthnChallenge(body.challengeId)
  } catch {
    return NextResponse.json(
      { error: 'Přihlášení obličeje je teď nedostupné. Použijte prosím e-mail a heslo.' },
      { status: 503 },
    )
  }

  if (!challenge || challenge.type !== 'authentication') {
    return NextResponse.json({ error: 'Platnost přihlášení vypršela. Zkuste to prosím znovu.' }, { status: 400 })
  }

  const credentials = await payload.find({
    collection: 'webauthn-credentials',
    where: { credentialId: { equals: body.response.id } },
    depth: 1,
    limit: 1,
    overrideAccess: true,
  })
  const stored = credentials.docs[0]
  const user = stored?.user && typeof stored.user === 'object' ? (stored.user as CredentialUser) : null

  // One answer for "unknown credential" and "bad signature" — no oracle for which accounts have a
  // passkey. The challenge is already consumed either way.
  const refuse = () =>
    NextResponse.json({ error: 'Přihlášení obličejem se nepodařilo. Zkuste to znovu nebo použijte heslo.' }, { status: 401 })

  if (!stored || !user || user.anonymizedAt) return refuse()

  const { rpID, expectedOrigins } = getWebAuthnConfig(request)

  let verified
  try {
    verified = await verifyAuthenticationResponse({
      response: body.response,
      expectedChallenge: challenge.challenge,
      expectedOrigin: expectedOrigins,
      expectedRPID: rpID,
      credential: {
        id: stored.credentialId,
        publicKey: fromBase64Url(stored.publicKey),
        counter: stored.counter,
        transports: parseTransports(stored.transports) as never,
      },
      requireUserVerification: true,
    })
  } catch {
    return refuse()
  }

  if (!verified.verified) return refuse()

  // A counter that goes backwards (and isn't the authenticator's "not supported" zero) means a
  // cloned authenticator. Refuse rather than overwrite the evidence.
  const nextCounter = verified.authenticationInfo.newCounter
  if (nextCounter !== 0 && nextCounter <= stored.counter) return refuse()

  await payload.update({
    collection: 'webauthn-credentials',
    id: stored.id,
    data: {
      counter: nextCounter,
      lastUsedAt: new Date().toISOString(),
      deviceType: verified.authenticationInfo.credentialDeviceType,
      backedUp: verified.authenticationInfo.credentialBackedUp,
    },
    overrideAccess: true,
  })

  const { token, expiresIn } = await buildPayloadToken(payload, user)

  writeAuditLog(payload, {
    action: 'auth.passkey_login',
    actor: Number(user.id),
    targetCollection: 'users',
    targetId: user.id,
    metadata: {
      credentialId: stored.credentialId,
      deviceLabel: stored.deviceLabel ?? null,
    },
    source: request,
  })

  const response = NextResponse.json({
    token,
    exp: Math.floor(Date.now() / 1000) + expiresIn,
    user: { id: user.id, email: user.email, role: user.role ?? 'user' },
  })
  // Web keeps working exactly as before; mobile reads the token from the body.
  const cookieName = `${payload.config.cookiePrefix ?? 'payload'}-token`
  response.headers.append(
    'Set-Cookie',
    [
      `${cookieName}=${token}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Lax',
      `Max-Age=${expiresIn}`,
      process.env.NODE_ENV === 'production' ? 'Secure' : '',
    ]
      .filter(Boolean)
      .join('; '),
  )
  return response
}
