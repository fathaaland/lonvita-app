import * as WebBrowser from 'expo-web-browser'

import { api, API_ORIGIN } from '@/lib/api'

/** The same redirect `openAuthSessionAsync` watches for. It must match the page in
 * `src/app/(frontend)/nativni-overeni` and the `lonvita` scheme in app.json. */
const REDIRECT_URL = 'lonvita://auth/turnstile'

export type TurnstileAction = 'register' | 'login'

/** Whether registration will be refused without a Cloudflare token. Public endpoint. */
export async function isTurnstileEnabled(): Promise<boolean> {
  try {
    const { turnstile } = await api.get<{ turnstile?: boolean }>('/auth/mode', { auth: false })
    return Boolean(turnstile)
  } catch {
    // If the probe fails, registration still tries without a token; a 428 opens the challenge then.
    return false
  }
}

/**
 * Opens the system browser on the Turnstile page and waits for it to redirect back with a token.
 * Returns null when the person closes the browser or the page cannot hand a token back.
 */
export async function requestTurnstileToken(action: TurnstileAction): Promise<string | null> {
  let result: Awaited<ReturnType<typeof WebBrowser.openAuthSessionAsync>>
  try {
    result = await WebBrowser.openAuthSessionAsync(
      `${API_ORIGIN}/nativni-overeni?action=${action}`,
      REDIRECT_URL,
    )
  } catch {
    return null
  }

  if (result.type !== 'success' || !result.url) return null
  const match = /[?&]token=([^&]+)/.exec(result.url)
  return match?.[1] ? decodeURIComponent(match[1]) : null
}
