import { NextResponse } from 'next/server'
import { getPayload } from 'payload'

import config from '@payload-config'

import { cached } from '@/lib/cache'

import type { ReferenceData } from '@/lib/reference-data'

const idOf = (value: unknown): number | null =>
  typeof value === 'number' ? value : typeof value === 'object' && value !== null && 'id' in value ? Number((value as { id: unknown }).id) : null

/**
 * The lists every page needs and every visitor sees the same: the obce (name and map position),
 * the event categories and the mikroregiony. One request instead of three, answered from the CDN —
 * they change a few times a year, and a page load no longer costs the database three queries.
 * Only fields anybody may read: an admin's fuller view of an obec goes through /api/municipalities.
 *
 * GET /api/reference
 */
export async function GET() {
  // Behind the CDN, Redis: each edge region and each cold function would otherwise ask the database
  // on its own miss. Bumped on every change of the three (lib/cache, the collections' hooks).
  const data = await cached('reference', 'all', REFERENCE_TTL_SECONDS, loadReferenceData)

  // Five minutes fresh, then served stale for up to a day while one request refreshes it in the
  // background: a new obec or a renamed category shows up within minutes, and the database sees
  // this query a few times an hour, not once per visit.
  return NextResponse.json(data, {
    headers: { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=86400, stale-if-error=86400' },
  })
}

/** The backstop when an invalidation is lost — a change shows within the hour at the latest. */
const REFERENCE_TTL_SECONDS = 60 * 60

async function loadReferenceData(): Promise<ReferenceData> {
  const payload = await getPayload({ config })
  const [municipalities, categories, microregions] = await Promise.all([
    payload.find({
      collection: 'municipalities',
      select: { name: true, lat: true, lng: true },
      sort: 'name',
      depth: 0,
      pagination: false,
      overrideAccess: true,
    }),
    payload.find({
      collection: 'event-categories',
      select: { name: true, icon: true, color: true },
      sort: 'name',
      depth: 0,
      pagination: false,
      overrideAccess: true,
    }),
    payload.find({
      collection: 'microregions',
      select: { name: true, mainMunicipality: true, municipalities: true },
      depth: 0,
      pagination: false,
      overrideAccess: true,
    }),
  ])

  return {
    municipalities: municipalities.docs.map((m) => ({ id: m.id, name: m.name, lat: m.lat, lng: m.lng })),
    categories: categories.docs.map((c) => ({ id: c.id, name: c.name, icon: c.icon ?? '', color: c.color ?? '' })),
    microregions: microregions.docs.map((r) => ({
      id: r.id,
      name: r.name,
      mainMunicipality: idOf(r.mainMunicipality),
      municipalities: (r.municipalities ?? []).map(idOf).filter((id): id is number => id !== null),
    })),
  }
}
