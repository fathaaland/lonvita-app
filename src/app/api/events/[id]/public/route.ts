import { NextResponse } from 'next/server'
import { getPayload } from 'payload'

import config from '@payload-config'

/**
 * An event as a signed-out visitor sees it (published, not deleted; Events.access.read with no user)
 * — the same answer for everybody, so the CDN can hand it out. A shared link brings a crowd to one
 * event page at once; each of them would otherwise be a query with the event's relations. Signed-in
 * people read /api/events/:id, which shows them their drafts and what their role lets them see.
 *
 * GET /api/events/:id/public
 */
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params
  if (!/^\d+$/.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const payload = await getPayload({ config })
  // No `user`, access enforced: exactly what an anonymous request to /api/events/:id would get.
  const event = await payload
    .findByID({ collection: 'events', id, depth: 1, overrideAccess: false, disableErrors: true })
    .catch(() => null)

  if (!event) {
    // Not cached: an event published a moment later must not stay "not found" for the visitor.
    return NextResponse.json({ error: 'Not found' }, { status: 404, headers: { 'Cache-Control': 'no-store' } })
  }

  // Half a minute fresh, a minute more served stale while it refreshes: an edit or a cancellation
  // reaches a signed-out visitor within about that. Registration numbers come live from
  // /api/events/registration-counts, not from here.
  return NextResponse.json(event, {
    headers: { 'Cache-Control': 'public, s-maxage=30, stale-while-revalidate=60' },
  })
}
