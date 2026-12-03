import { NextResponse } from 'next/server'
import { getPayload } from 'payload'
import { generateRegistrationOptions } from '@simplewebauthn/server'

import config from '@payload-config'
import { storeWebAuthnChallenge } from '@/lib/auth/webauthn-challenge'
import { getWebAuthnConfig, parseTransports, webAuthnUserHandle } from '@/lib/auth/webauthn-server'

/**
 * POST /api/auth/passkey/register/options
 *
 * Starts enrolling a passkey (Face ID / Touch ID / Android biometrics) for the signed-in account.
 * Requires an `Authorization: JWT <token>` header (native) or the session cookie (web).
 */
export async function POST(request: Request) {
  const payload = await getPayload({ config })
  const { user } = await payload.auth({ headers: request.headers })
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const [credentials, profiles] = await Promise.all([
    payload.find({
      collection: 'webauthn-credentials',
      where: { user: { equals: user.id } },
      depth: 0,
      limit: 100,
      overrideAccess: true,
    }),
    payload.find({
      collection: 'profiles',
      where: { user: { equals: user.id } },
      depth: 0,
      limit: 1,
      overrideAccess: true,
    }),
  ])

  const profile = profiles.docs[0]
  const { rpID, rpName } = getWebAuthnConfig(request)

  try {
    const options = await generateRegistrationOptions({
      rpID,
      rpName,
      userName: user.email,
      userDisplayName: (profile?.fullName as string | undefined) ?? user.email,
      userID: webAuthnUserHandle(user.id),
      attestationType: 'none',
      excludeCredentials: credentials.docs.map((credential) => ({
        id: credential.credentialId,
        transports: parseTransports(credential.transports),
      })),
      authenticatorSelection: {
        residentKey: 'preferred',
        userVerification: 'preferred',
      },
    })

    const challengeId = await storeWebAuthnChallenge({
      challenge: options.challenge,
      type: 'registration',
      userId: Number(user.id),
    })

    return NextResponse.json({ challengeId, options })
  } catch {
    return NextResponse.json(
      { error: 'Registrace přihlášení obličejem teď není dostupná. Zkuste to prosím později.' },
      { status: 503 },
    )
  }
}
