import { sessionTokenFromCookies } from '@/lib/security/rate-limit'

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

/** The browser's own word on where a request came from — scripts on a page can't set it. */
const SAME_SITE_FETCH = new Set(['same-origin', 'same-site', 'none'])

/** Origins whose pages may write with the session cookie: the app's own address (NEXT_PUBLIC_APP_URL). */
export const allowedOrigins = (appUrl = process.env.NEXT_PUBLIC_APP_URL): string[] => {
  try {
    return appUrl ? [new URL(appUrl).origin] : []
  } catch {
    return []
  }
}

/**
 * A write to the API that another site's page made with the user's session cookie — cross-site request
 * forgery. The session strategy (collections/auth/strategies/payload-token-jwt) replaces Payload's own,
 * and with it Payload's Origin check; SameSite=Lax alone still lets a same-site page through and relies
 * on every browser honouring it. Checked here because only here is the method known: a cross-site
 * *navigation* (a link in an e-mail, the return from Google's sign-in) must keep its session.
 *
 * Refused only on positive evidence. Sec-Fetch-Site when the browser sends it (all current ones);
 * otherwise an Origin that isn't the app's. No cookie, or neither header (curl, a server, a load test):
 * nothing a victim's browser could have been made to send — not refused.
 */
export function isCrossSiteWrite(
  method: string,
  pathname: string,
  headers: Headers,
  origins: readonly string[] = allowedOrigins(),
): boolean {
  if (!UNSAFE_METHODS.has(method.toUpperCase()) || !pathname.startsWith('/api/')) return false
  if (!sessionTokenFromCookies(headers.get('cookie'))) return false
  const site = headers.get('sec-fetch-site')
  if (site) return !SAME_SITE_FETCH.has(site)
  const origin = headers.get('origin')
  return Boolean(origin && origins.length > 0 && !origins.includes(origin))
}
