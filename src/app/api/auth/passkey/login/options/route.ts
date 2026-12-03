import { NextResponse } from 'next/server'
import { generateAuthenticationOptions } from '@simplewebauthn/server'

import { storeWebAuthnChallenge } from '@/lib/auth/webauthn-challenge'
import { getWebAuthnConfig } from '@/lib/auth/webauthn-server'

/**
 * POST /api/auth/passkey/login/options
 *
 * No e-mail needed: a discoverable passkey lets the platform show the account picker itself. The
 * response deliberately says nothing about whether any passkey exists for a given person.
 */
export async function POST(request: Request) {
  const { rpID } = getWebAuthnConfig(request)

  try {
    const options = await generateAuthenticationOptions({
      rpID,
      userVerification: 'preferred',
      allowCredentials: [],
    })
    const challengeId = await storeWebAuthnChallenge({
      challenge: options.challenge,
      type: 'authentication',
    })
    return NextResponse.json({ challengeId, options })
  } catch {
    return NextResponse.json(
      { error: 'Přihlášení obličejem teď není dostupné. Použijte prosím e-mail a heslo.' },
      { status: 503 },
    )
  }
}
