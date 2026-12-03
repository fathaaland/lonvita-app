'use client'

import { useSearchParams } from 'next/navigation'
import { useEffect, useState } from 'react'

import { TURNSTILE_SITE_KEY, Turnstile } from '@/components/Turnstile'

/** Must match `src/lib/turnstile.ts` in the mobile app and the URL scheme in app.json. */
const REDIRECT_URL = 'lonvita://auth/turnstile'

type Action = 'register' | 'login'

/**
 * Renders Cloudflare's widget for the action the app asked for, then hands the one-time token back
 * through the app's URL scheme. `openAuthSessionAsync` on the phone watches for exactly this
 * redirect and closes the browser sheet.
 */
export function NativeTurnstileChallenge() {
  const params = useSearchParams()
  const action: Action = params.get('action') === 'login' ? 'login' : 'register'
  const [token, setToken] = useState<string | null>(null)

  useEffect(() => {
    if (!token) return
    // A custom scheme is what ASWebAuthenticationSession / Chrome Custom Tabs hand back to the app.
    // If the app isn't installed the browser simply stays on this page and the note below applies.
    window.location.replace(`${REDIRECT_URL}?token=${encodeURIComponent(token)}`)
  }, [token])

  if (!TURNSTILE_SITE_KEY) {
    return (
      <p className="mt-6 rounded-lg bg-[#F7EDD8] p-3 text-sm leading-6 text-[#9A6A1E]">
        Ověření proti robotům není na serveru nakonfigurované. Zavřete okno a zkuste to znovu
        později.
      </p>
    )
  }

  return (
    <div className="mt-6 flex flex-col items-center gap-4">
      {token ? (
        <p className="text-sm font-semibold text-[#3F7A4B]">Ověřeno, vracím vás do aplikace…</p>
      ) : (
        <Turnstile action={action} onToken={setToken} />
      )}
      <p className="text-xs leading-5 text-[#9B948D]">
        Pokud se aplikace neotevře, zavřete toto okno a zkuste to znovu.
      </p>
    </div>
  )
}
