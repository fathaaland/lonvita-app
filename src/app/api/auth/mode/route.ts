import { NextResponse } from 'next/server'

import { isGoogleAuthConfigured } from '@/lib/auth/google/provider'
import { isTurnstileEnabled } from '@/lib/security/turnstile'

// Public — tells the sign-in page which external providers are actually wired up, so it never
// offers a button that would dead-end on a missing GOOGLE_CLIENT_ID. `turnstile` tells the native
// app whether registration needs the browser challenge before it can submit.
export async function GET() {
  return NextResponse.json({ google: isGoogleAuthConfigured(), turnstile: isTurnstileEnabled() })
}
