import { hasLiveSession, jwtSecretKey } from '@/lib/auth/sessions'

import type { AuthStrategyFunctionArgs } from 'payload'

type AuthenticatedUser = { collection?: string; _strategy?: string; _sid?: string; _mfaSetupRequired?: boolean }

/** How often a user's last-seen time is written — enough to count active users over 90 days. */
export const LAST_SEEN_EVERY_MS = 12 * 60 * 60 * 1000

/** The account was used now: written straight to the row (no hooks, no audit — it's bookkeeping), at
 * most once in LAST_SEEN_EVERY_MS, never holding the request up nor failing it. */
function noteSeen(payload: AuthStrategyFunctionArgs['payload'], user: { id: number; lastSeenAt?: string | null }) {
  const last = user.lastSeenAt ? new Date(user.lastSeenAt).getTime() : 0
  if (Date.now() - last < LAST_SEEN_EVERY_MS) return
  payload.db
    .updateOne({ collection: 'users', id: user.id, data: { lastSeenAt: new Date().toISOString() } })
    .catch(() => undefined)
}

/** The token from an `Authorization: JWT …` / `Bearer …` header — Payload's own JWT strategy reads
 * those too, so this one must: otherwise a header token would skip the checks made here. */
function tokenFromAuthorization(headers: Headers): string | null {
  const match = /^(?:JWT|Bearer)\s+(\S+)$/i.exec(headers.get('authorization')?.trim() ?? '')
  return match?.[1] ?? null
}

function tokenFromCookies(headers: Headers, cookieName: string): string | null {
  const cookieHeader = headers.get('cookie')
  if (!cookieHeader) return null

  const cookies = new Map<string, string>()
  cookieHeader.split(';').forEach((c) => {
    const [name, ...rest] = c.trim().split('=')
    if (!name) return
    // A malformed escape (%E0%A4%A) in some unrelated cookie must not turn every request into a 500.
    try {
      cookies.set(name, decodeURI(rest.join('=')))
    } catch {
      // not ours to read — skipped
    }
  })

  return cookies.get(cookieName) ?? null
}

const authenticateViaPayloadToken = async ({ headers, payload }: AuthStrategyFunctionArgs) => {
  const token = tokenFromCookies(headers, `${payload.config.cookiePrefix}-token`) ?? tokenFromAuthorization(headers)
  if (!token) return null

  try {
    const { jwtVerify } = await import('jose')
    const { payload: decoded } = await jwtVerify(token, jwtSecretKey())

    const user = await payload.findByID({
      id: decoded.id as number,
      collection: decoded.collection as 'users',
      // Runs on every signed-in request: the account row only, no relations populated (the default
      // depth would add a query per relation to the hottest path in the app).
      depth: 0,
      overrideAccess: true,
    })

    // A deleted (anonymized) account — a token minted before still verifies, but nobody is behind it.
    if (!user || (user as { anonymizedAt?: string | null }).anonymizedAt) return null
    // Signed out, the password reset, or the session ended otherwise: the token still verifies, but
    // its session is gone (lib/auth/sessions) — the same check Payload's own JWT strategy makes.
    if (!hasLiveSession(user as Parameters<typeof hasLiveSession>[0], decoded.sid)) return null

    noteSeen(payload, user as { id: number; lastSeenAt?: string | null })

    const u = user as unknown as AuthenticatedUser
    // A platform admin without the second factor on (lib/auth/admin-mfa) acts as an ordinary user
    // until it's set up: the password alone never carries platform rights.
    const account = user as { role?: string | null; totpEnabledAt?: string | null }
    if (account.role === 'admin' && !account.totpEnabledAt) {
      account.role = 'user'
      u._mfaSetupRequired = true
    }
    u.collection = decoded.collection as string
    u._strategy = 'payload-token-jwt'
    u._sid = decoded.sid as string

    return user
  } catch {
    return null
  }
}

export const payloadTokenJwtStrategy = {
  name: 'payload-token-jwt',
  authenticate: async (args: AuthStrategyFunctionArgs) => {
    // The one way in: the payload-token (cookie, or the Authorization header Payload's own strategy
    // would read), whether it came from a password login, the Google callback or the second step.
    return { user: await authenticateViaPayloadToken(args) }
  },
}
