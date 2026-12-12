import { NextResponse } from 'next/server'

import { CURRENT_PATH_HEADER } from '@/lib/auth/redirect'
import { acceptCorrelationId } from '@/lib/logger/correlation'
import { isCrossSiteWrite } from '@/lib/security/cross-site'
import {
  consumeRateLimit,
  consumeReadLimit,
  getClientIp,
  isMeteredRead,
  isMeteredWrite,
  normalizeRateLimitPath,
  PROXY_RATE_LIMITS,
  READ_RATE_LIMITS,
  sessionTokenFromCookies,
  WRITE_RATE_LIMITS,
} from '@/lib/security/rate-limit'

import type { NextRequest } from 'next/server'

const applySecurityHeaders = (response: NextResponse) => {
  response.headers.set('X-Frame-Options', 'DENY')
  response.headers.set('X-Content-Type-Options', 'nosniff')
  response.headers.set('X-XSS-Protection', '1; mode=block')
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin')
  response.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), interest-cohort=()')
  if (process.env.NODE_ENV === 'production') {
    response.headers.set('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload')
  }
  return response
}

const tooMany = (message: string, retryAfter: number, correlationId: string) =>
  NextResponse.json(
    { errors: [{ message }], correlationId },
    { status: 429, headers: { 'Retry-After': String(retryAfter), 'x-correlation-id': correlationId } },
  )

/** Answers a metered endpoint over its limit before the route runs at all — in the same
 * `{ errors: [{ message }] }` shape Payload uses, so the client shows the message as is. */
const rateLimited = async (request: NextRequest, correlationId: string): Promise<NextResponse | null> => {
  const pathname = normalizeRateLimitPath(request.nextUrl.pathname)
  const ip = getClientIp(request.headers)

  const limit = request.method === 'POST' ? PROXY_RATE_LIMITS[pathname] : undefined
  if (limit) {
    const result = await consumeRateLimit({
      namespace: `route:${pathname}`,
      identifier: ip,
      max: limit.max,
      windowSeconds: limit.windowSeconds,
    })
    if (!result.allowed) return tooMany(limit.message, result.retryAfter, correlationId)
  }

  if (isMeteredRead(request.method, pathname)) {
    const result = await consumeReadLimit(request.headers)
    return result.allowed ? null : tooMany(READ_RATE_LIMITS.message, result.retryAfter, correlationId)
  }

  // Every write, on top of any limit of its own path: what one session and one address may make
  // the database do in a minute (WRITE_RATE_LIMITS).
  if (!isMeteredWrite(request.method, pathname)) return null
  const token = sessionTokenFromCookies(request.headers.get('cookie'))
  const results = await Promise.all([
    consumeRateLimit({ namespace: 'writes:ip', identifier: ip, ...WRITE_RATE_LIMITS.ip }),
    ...(token ? [consumeRateLimit({ namespace: 'writes:session', identifier: token, ...WRITE_RATE_LIMITS.session })] : []),
  ])
  const blocked = results.filter((r) => !r.allowed)
  if (blocked.length === 0) return null
  return tooMany(WRITE_RATE_LIMITS.message, Math.max(...blocked.map((r) => r.retryAfter)), correlationId)
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl
  const correlationId = acceptCorrelationId(request.headers.get('x-correlation-id')) ?? crypto.randomUUID()

  // Before anything runs on the user's behalf (lib/security/cross-site).
  if (isCrossSiteWrite(request.method, pathname, request.headers)) {
    return applySecurityHeaders(
      NextResponse.json(
        { errors: [{ message: 'Požadavek z cizího webu byl odmítnut.' }], correlationId },
        { status: 403, headers: { 'x-correlation-id': correlationId } },
      ),
    )
  }

  const limitedResponse = await rateLimited(request, correlationId)
  if (limitedResponse) return applySecurityHeaders(limitedResponse)

  const requestHeaders = new Headers(request.headers)
  requestHeaders.set('x-correlation-id', correlationId)
  requestHeaders.set(CURRENT_PATH_HEADER, pathname)

  const response = NextResponse.next({ request: { headers: requestHeaders } })
  response.headers.set('x-correlation-id', correlationId)
  // Readable from JS on purpose: it carries no authority, and it is the only way a browser can
  // quote the id of the request that rendered the page when it reports a crash to /api/log.
  // Response headers aren't reachable from the document, so a cookie is the mechanism left.
  response.cookies.set('x-correlation-id', correlationId, {
    httpOnly: false,
    sameSite: 'lax',
    path: '/',
    secure: process.env.NODE_ENV === 'production',
  })

  return applySecurityHeaders(response)
}

export const config = {
  matcher: [
    // The event share images stay out like the other images: the correlation cookie set here would
    // keep Vercel's CDN from caching them (it doesn't cache a response that sets a cookie).
    '/((?!admin|monitoring|trpc|_vercel|_next/static|_next/image|favicon.ico|api/events/[^/]+/share-image|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}
