import { NextResponse } from 'next/server'
import { getPayload } from 'payload'
import { verifyRegistrationResponse } from '@simplewebauthn/server'

import config from '@payload-config'
import { writeAuditLog } from '@/collections/shared/auditLog'
import { takeWebAuthnChallenge } from '@/lib/auth/webauthn-challenge'
import { getWebAuthnConfig, toBase64Url } from '@/lib/auth/webauthn-server'

type VerifyBody = {
  challengeId?: string
  response?: Parameters<typeof verifyRegistrationResponse>[0]['response']
  deviceLabel?: string
}

/**
 * POST /api/auth/passkey/register/verify
 * Body: { challengeId, response, deviceLabel? }
 *
 * Stores the public key of a freshly created passkey. No biometric data is ever sent or stored —
 * the authenticator only signs the challenge with the private key it keeps.
 */
export async function POST(request: Request) {
  const payload = await getPayload({ config })
  const { user } = await payload.auth({ headers: request.headers })
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = (await request.json().catch(() => ({}))) as VerifyBody
  if (!body.challengeId || !body.response) {
    return NextResponse.json({ error: 'Chybí odpověď zařízení.' }, { status: 400 })
  }

  let challenge
  try {
    challenge = await takeWebAuthnChallenge(body.challengeId)
  } catch {
    return NextResponse.json(
      { error: 'Registrace přihlášení obličejem teď není dostupná. Zkuste to prosím později.' },
      { status: 503 },
    )
  }

  if (!challenge || challenge.type !== 'registration' || challenge.userId !== Number(user.id)) {
    return NextResponse.json({ error: 'Platnost požadavku vypršela. Zkuste to prosím znovu.' }, { status: 400 })
  }

  const { rpID, expectedOrigins } = getWebAuthnConfig(request)

  let verified
  try {
    verified = await verifyRegistrationResponse({
      response: body.response,
      expectedChallenge: challenge.challenge,
      expectedOrigin: expectedOrigins,
      expectedRPID: rpID,
      requireUserVerification: true,
    })
  } catch {
    return NextResponse.json({ error: 'Zařízení se nepodařilo ověřit. Zkuste to prosím znovu.' }, { status: 400 })
  }

  if (!verified.verified || !verified.registrationInfo) {
    return NextResponse.json({ error: 'Zařízení se nepodařilo ověřit. Zkuste to prosím znovu.' }, { status: 400 })
  }

  const { credential, credentialDeviceType, credentialBackedUp, aaguid } = verified.registrationInfo
  const deviceLabel = body.deviceLabel?.trim().slice(0, 80) || 'Toto zařízení'

  try {
    await payload.create({
      collection: 'webauthn-credentials',
      data: {
        user: user.id,
        credentialId: credential.id,
        publicKey: toBase64Url(credential.publicKey),
        counter: credential.counter,
        transports: JSON.stringify(credential.transports ?? []),
        deviceLabel,
        deviceType: credentialDeviceType,
        backedUp: credentialBackedUp,
        aaguid,
      },
      overrideAccess: true,
    })
  } catch {
    return NextResponse.json(
      { error: 'Toto zařízení už je k účtu připojené. Zkuste přihlášení obličejem znovu.' },
      { status: 409 },
    )
  }

  writeAuditLog(payload, {
    action: 'auth.passkey_registered',
    actor: Number(user.id),
    targetCollection: 'webauthn-credentials',
    targetId: credential.id,
    metadata: { deviceLabel, deviceType: credentialDeviceType, backedUp: credentialBackedUp },
    source: request,
  })

  return NextResponse.json({ verified: true, credentialId: credential.id, deviceLabel })
}
