import { createHash } from 'node:crypto'

import Redis from 'ioredis'

import { logger } from '@/lib/logger'
import { serializeError } from '@/lib/logger/serialize-error'

export type RateLimitConfig = {
  max: number
  windowSeconds: number
}

export type RateLimitResult = {
  allowed: boolean
  retryAfter: number
  /** Set when the limiter itself could not answer and `failureMode: 'deny'` turned that away. */
  unavailable?: boolean
}

/** What to do when the backend can't be reached: stay usable (`allow`, the default — sign-in must
 * not go down with Redis) or refuse (`deny`, for endpoints where an unmetered caller is worse). */
type RateLimitFailureMode = 'allow' | 'deny'

type RateLimitStore = Pick<Redis, 'eval'>

/**
 * Endpoints metered in `src/proxy.ts`, before any route code runs — for the ones whose handler
 * isn't ours (Payload's own auth REST + GraphQL) or that should be turned away before they
 * do any work. Keyed by pathname, POST only. Per client IP, so set with shared addresses in
 * mind: a seniors' club signing in together from one obec Wi-Fi must not hit the login limit.
 * Brute force on a single account is Payload's own job (Users.auth.maxLoginAttempts); this is
 * the cap on one address trying many accounts.
 */
export const PROXY_RATE_LIMITS: Record<string, RateLimitConfig & { message: string }> = {
  // A whole club or obec office behind one address signs in together (a course, a meeting) — 20
  // locked them out. Guessing isn't what this stops: after a few failures from one address the form
  // needs Turnstile (lib/security/turnstile), and each account locks itself (maxLoginAttempts).
  '/api/users/login': {
    max: 150,
    windowSeconds: 15 * 60,
    message: 'Příliš mnoho pokusů o přihlášení. Zkuste to znovu za 15 minut.',
  },
  // The second step of an admin's sign-in (lib/auth/admin-mfa) — each account also locks itself
  // after a few wrong codes; this caps one address trying many challenges.
  '/api/auth/mfa/verify': {
    max: 30,
    windowSeconds: 15 * 60,
    message: 'Příliš mnoho pokusů o ověření. Zkuste to znovu za 15 minut.',
  },
  '/api/auth/register': {
    max: 20,
    windowSeconds: 60 * 60,
    message: 'Příliš mnoho registrací z této sítě. Zkuste to znovu za hodinu.',
  },
  // Payload's built-in password-reset endpoints are reachable next to our own /api/auth/* ones
  // (which carry their own limit, enforcePasswordResetRateLimit) — without this they would be
  // an unmetered way to send reset e-mails to anybody.
  '/api/users/forgot-password': {
    max: 5,
    windowSeconds: 15 * 60,
    message: 'Příliš mnoho žádostí o obnovení hesla. Zkuste to znovu za 15 minut.',
  },
  '/api/users/reset-password': {
    max: 5,
    windowSeconds: 15 * 60,
    message: 'Příliš mnoho pokusů o obnovení hesla. Zkuste to znovu za 15 minut.',
  },
  // GraphQL carries a login mutation of its own, so leaving it open would undo the login limit.
  '/api/graphql': {
    max: 60,
    windowSeconds: 60,
    message: 'Příliš mnoho požadavků. Zkuste to znovu za minutu.',
  },
  // Uploads cost storage and image processing, and any signed-in account can make them.
  '/api/media': {
    max: 30,
    windowSeconds: 15 * 60,
    message: 'Příliš mnoho nahraných souborů. Zkuste to znovu za 15 minut.',
  },
  '/api/seed': {
    max: 5,
    windowSeconds: 15 * 60,
    message: 'Příliš mnoho požadavků. Zkuste to znovu za 15 minut.',
  },
}

/**
 * Every other write to the API (POST, PUT, PATCH, DELETE under /api) — Payload's REST collections
 * (registrations, events, profiles…) and our own routes. Not a guard against guessing (that's the
 * per-path limits above) but a cap on what one client can make the database do: a script with an
 * account would otherwise write as fast as it can. Per sign-in session where there is one (the
 * token cookie, hashed — unverified here, but a made-up token only gets 401s and still counts
 * against its address), and per address with room for a whole obec office behind one Wi-Fi.
 * An organizer approving or marking attendance for a full event clicks well under the session cap.
 */
export const WRITE_RATE_LIMITS = {
  session: { max: 120, windowSeconds: 60 },
  ip: { max: 600, windowSeconds: 60 },
  message: 'Příliš mnoho požadavků najednou. Zkuste to prosím za minutu znovu.',
} as const

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

/** Writes with a limit of their own already (the crash reports from the browser). */
const WRITE_LIMIT_EXEMPT = new Set(['/api/log'])

/** Whether a request counts against WRITE_RATE_LIMITS — `pathname` as normalizeRateLimitPath gives it. */
export const isMeteredWrite = (method: string, pathname: string): boolean =>
  WRITE_METHODS.has(method.toUpperCase()) && pathname.startsWith('/api/') && !WRITE_LIMIT_EXEMPT.has(pathname)

/**
 * Reads of the API that reach our code, not the CDN's copy: a cap on a script walking the tables or
 * asking for the same heavy list over and over. Well above what people do — an obec admin's statistics
 * load in dozens of requests at once, and a whole hall may sit behind one Wi-Fi address. How much one
 * read may return is bounded separately (lib/api/read-bounds).
 */
export const READ_RATE_LIMITS = {
  session: { max: 600, windowSeconds: 60 },
  ip: { max: 2000, windowSeconds: 60 },
  message: 'Příliš mnoho požadavků najednou. Zkuste to prosím za minutu znovu.',
} as const

/**
 * Reads the proxy doesn't count: the uptime monitors, files, and the answers the CDN caches — the
 * proxy runs before the CDN, so counting them there would cost a Redis call on every cached answer.
 * The ones that cost the database something count themselves on a cache miss (lib/security/read-limit;
 * share-image has a limit of its own).
 */
const READ_LIMIT_EXEMPT =
  /^\/api\/(?:health|reference|media\/file\/.+|events\/(?:upcoming|registration-counts|[^/]+\/(?:public|share-image)))$/

/** Whether the proxy counts a request against READ_RATE_LIMITS — `pathname` as normalizeRateLimitPath gives it. */
export const isMeteredRead = (method: string, pathname: string): boolean =>
  ['GET', 'HEAD'].includes(method.toUpperCase()) && pathname.startsWith('/api/') && !READ_LIMIT_EXEMPT.test(pathname)

/** The sign-in token from a Cookie header, if any (`<cookiePrefix>-token`, Payload's default prefix). */
export const sessionTokenFromCookies = (cookieHeader: string | null): string | null => {
  const match = /(?:^|;\s*)payload-token=([^;]+)/.exec(cookieHeader ?? '')
  return match?.[1] ?? null
}

/**
 * The key a path is metered under. The limits are looked up by exact path, so `/api/users/login/`,
 * `//api/users/login` or `/api/users/%6Cogin` — which may still reach the same route — must not
 * fall through to "no limit".
 */
export const normalizeRateLimitPath = (pathname: string): string => {
  let path = pathname
  try {
    path = decodeURIComponent(pathname)
  } catch {
    // Malformed escapes: meter the raw path.
  }
  path = path.toLowerCase().replace(/\/+/g, '/')
  return path.length > 1 ? path.replace(/\/$/, '') : path
}

const PASSWORD_RESET_ACTION_LIMIT: RateLimitConfig = {
  max: 5,
  windowSeconds: 15 * 60,
}

const MAX_CLIENT_IP_LENGTH = 256

let redis: RateLimitStore | null | undefined

const getRedis = (): RateLimitStore | null => {
  if (redis !== undefined) return redis

  if (process.env.REDIS_URL) {
    const client = new Redis(process.env.REDIS_URL, {
      retryStrategy: (times: number) => Math.min(times * 50, 2000),
      // Every sign-in waits on this. With ioredis's defaults a Redis that stops answering held each
      // login for 20 retries; now it gives up within a second and the limit fails open (failureMode).
      commandTimeout: 1_000,
      maxRetriesPerRequest: 1,
      // A managed Redis's ACL user may not run INFO (see lib/valkey/client).
      enableReadyCheck: false,
    })

    client.on('error', () => undefined)
    redis = client
  } else {
    redis = null
  }

  return redis
}

const hashIdentifier = (identifier: string): string => createHash('sha256').update(identifier).digest('hex')

/**
 * Count and expiry in one step. As two separate calls, a process dying between INCR and EXPIRE
 * leaves a counter with no TTL — a permanent lockout for whoever it belongs to. A counter found
 * without one (left behind exactly like that) gets its window back here instead of living on.
 */
const HIT_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
local ttl = redis.call('TTL', KEYS[1])
if ttl < 0 then
  redis.call('EXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return {count, ttl}
`

export const getClientIp = (requestHeaders: { get: (name: string) => string | null }): string => {
  // Vercel sets x-vercel-forwarded-for itself and a client can't forge it. The first element of
  // x-forwarded-for is only trustworthy while Vercel overwrites that header — any proxy put in
  // front later would hand the client control over its own rate-limit key.
  const vercel = requestHeaders.get('x-vercel-forwarded-for')?.split(',')[0]?.trim()
  const forwardedFor = requestHeaders.get('x-forwarded-for')?.split(',')[0]?.trim()
  return (vercel || forwardedFor || requestHeaders.get('x-real-ip')?.trim() || 'unknown').slice(0, MAX_CLIENT_IP_LENGTH)
}

/** Load tests only: multiplies every limit. Honoured on Vercel PREVIEW deployments and outside
 * production — never on the production deployment, whatever the variable says. */
const limitMultiplier = (): number => {
  const raw = Number(process.env.RATE_LIMIT_MULTIPLIER)
  if (!Number.isFinite(raw) || raw <= 1) return 1
  if (process.env.VERCEL_ENV === 'production') return 1
  if (process.env.NODE_ENV === 'production' && process.env.VERCEL_ENV !== 'preview') return 1
  return Math.min(raw, 10_000)
}

export const consumeRateLimit = async ({
  namespace,
  identifier,
  max: baseMax,
  windowSeconds,
  store = getRedis(),
  failureMode = 'allow',
}: {
  namespace: string
  identifier: string
  max: number
  windowSeconds: number
  store?: RateLimitStore | null
  failureMode?: RateLimitFailureMode
}): Promise<RateLimitResult> => {
  const max = baseMax * limitMultiplier()
  const retryAfter = windowSeconds
  const unavailableResult: RateLimitResult =
    failureMode === 'deny' ? { allowed: false, retryAfter, unavailable: true } : { allowed: true, retryAfter }

  if (!store) {
    return unavailableResult
  }

  const key = `ratelimit:${namespace}:${hashIdentifier(identifier)}`

  try {
    const [count, ttl] = (await store.eval(HIT_SCRIPT, 1, key, String(windowSeconds))) as [number, number]

    if (count <= max) {
      return { allowed: true, retryAfter }
    }

    logger.warn('Rate limit exceeded', {
      event: 'security.rate_limit_exceeded',
      namespace,
      max,
      windowSeconds,
      count,
    })

    return {
      allowed: false,
      retryAfter: ttl > 0 ? ttl : retryAfter,
    }
  } catch (error) {
    // By default this keeps authentication usable when the rate-limit backend is unavailable.
    // Failing *open* has to be loud: until it shows up in the log, the app silently has no
    // rate limiting at all.
    logger.error('Rate limit backend unavailable', {
      event: 'security.rate_limit_backend_unavailable',
      namespace,
      failureMode,
      ...serializeError(error),
    })
    return unavailableResult
  }
}

/** How long reads go uncounted after the backend failed to answer. */
const READ_METERING_PAUSE_MS = 30_000
let readMeteringPausedUntil = 0

/**
 * Counts one read against READ_RATE_LIMITS, per session and per address. Fails open like the other
 * limits, and then stops asking for a while: a Redis that hangs takes a second to time out, which a
 * sign-in can bear and every read of every page can't.
 */
export const consumeReadLimit = async (
  requestHeaders: { get: (name: string) => string | null },
  store?: RateLimitStore | null,
): Promise<RateLimitResult> => {
  const open: RateLimitResult = { allowed: true, retryAfter: READ_RATE_LIMITS.ip.windowSeconds }
  if (Date.now() < readMeteringPausedUntil) return open

  const token = sessionTokenFromCookies(requestHeaders.get('cookie'))
  // `deny` only to tell "couldn't answer" from "allowed" — it is let through below.
  const shared = { failureMode: 'deny', store } as const
  const results = await Promise.all([
    consumeRateLimit({ namespace: 'reads:ip', identifier: getClientIp(requestHeaders), ...READ_RATE_LIMITS.ip, ...shared }),
    ...(token
      ? [consumeRateLimit({ namespace: 'reads:session', identifier: token, ...READ_RATE_LIMITS.session, ...shared })]
      : []),
  ])
  if (results.some((r) => r.unavailable)) {
    readMeteringPausedUntil = Date.now() + READ_METERING_PAUSE_MS
    return open
  }
  const blocked = results.filter((r) => !r.allowed)
  if (blocked.length === 0) return open
  return { allowed: false, retryAfter: Math.max(...blocked.map((r) => r.retryAfter)) }
}

export const enforcePasswordResetRateLimit = async ({
  operation,
  requestHeaders,
  email,
}: {
  operation: 'forgot-password' | 'reset-password'
  requestHeaders: { get: (name: string) => string | null }
  email?: string
}): Promise<RateLimitResult> => {
  const identifiers = [
    {
      namespace: `password-reset-action:${operation}:ip`,
      value: getClientIp(requestHeaders),
    },
  ]

  if (operation === 'forgot-password' && email) {
    identifiers.push({
      namespace: `password-reset-action:${operation}:email`,
      value: email,
    })
  }

  const results = await Promise.all(
    identifiers.map(({ namespace, value }) =>
      consumeRateLimit({
        namespace,
        identifier: value,
        ...PASSWORD_RESET_ACTION_LIMIT,
      }),
    ),
  )

  const blocked = results.filter((result) => !result.allowed)
  if (blocked.length === 0) {
    return { allowed: true, retryAfter: PASSWORD_RESET_ACTION_LIMIT.windowSeconds }
  }

  return {
    allowed: false,
    retryAfter: Math.max(...blocked.map((result) => result.retryAfter)),
  }
}
