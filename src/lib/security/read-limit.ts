import { NextResponse } from 'next/server'

import { consumeReadLimit, READ_RATE_LIMITS } from '@/lib/security/rate-limit'

/**
 * The read limit of a route the CDN caches, asked from the route itself: the proxy runs in front of
 * the CDN and would count (and slow down) the answers that cost us nothing, while this runs only when
 * the cache didn't have one — which a made-up query string can force every time.
 * Null = go on. Never cached, so nobody else is handed the refusal.
 */
export async function refuseExcessReads(request: Request): Promise<NextResponse | null> {
  const { allowed, retryAfter } = await consumeReadLimit(request.headers)
  if (allowed) return null
  return NextResponse.json(
    { error: READ_RATE_LIMITS.message, code: 'rate_limited' },
    { status: 429, headers: { 'Retry-After': String(retryAfter), 'Cache-Control': 'no-store' } },
  )
}
