import { getPayload, Payload } from 'payload'
import config from '@/payload.config'

import { describe, it, beforeAll, afterAll, expect } from 'vitest'

import { GET as getReference } from '@/app/api/reference/route'
import { GET as getPublicEvent } from '@/app/api/events/[id]/public/route'

import type { ReferenceData } from '@/lib/reference-data'

// Both answers are cached on the CDN for everybody, so they may only ever hold what a signed-out
// visitor is allowed to see.

let payload: Payload

const STAMP = Date.now()
const DAY = 24 * 60 * 60 * 1000

describe('Public reads served from the CDN', () => {
  let muni: { id: number }
  let otherMuni: { id: number }
  let region: { id: number }
  let category: { id: number }
  let organizer: { id: number }
  const ids: Record<string, number> = {}

  const makeEvent = async (name: string, data: Record<string, unknown>) => {
    const event = await payload.create({
      collection: 'events',
      data: {
        title: `Public ${STAMP} ${name}`,
        dateTime: new Date(Date.now() + 5 * DAY).toISOString(),
        locationText: 'Náves',
        lat: 49.5661,
        lng: 15.9403,
        capacity: 10,
        organizer: organizer.id,
        municipality: muni.id,
        categories: [category.id],
        isPaid: false,
        registrationApprovalMode: 'auto',
        ...data,
      } as never,
      overrideAccess: true,
      context: { skipNotifications: true },
    })
    ids[name] = event.id as number
  }

  const publicEvent = (id: number | string) =>
    getPublicEvent(new Request(`http://localhost/api/events/${id}/public`), { params: Promise.resolve({ id: String(id) }) })

  beforeAll(async () => {
    payload = await getPayload({ config: await config })
    const makeMuni = (name: string) =>
      payload.create({
        collection: 'municipalities',
        data: {
          name: `Public ${STAMP} ${name}`,
          rulesForCreation: 'approved_organizers',
          lat: 49.5661,
          lng: 15.9403,
          eventRadiusKm: 15,
          billingNote: 'jen pro platformu',
        } as never,
        overrideAccess: true,
      })
    muni = await makeMuni('A')
    otherMuni = await makeMuni('B')
    region = await payload.create({
      collection: 'microregions',
      data: { name: `Public ${STAMP}`, mainMunicipality: muni.id, municipalities: [muni.id, otherMuni.id] } as never,
      overrideAccess: true,
    })
    category = await payload.create({
      collection: 'event-categories',
      data: { name: `Public ${STAMP}` },
      overrideAccess: true,
    })
    organizer = await payload.create({
      collection: 'users',
      data: { email: `public-reads-${STAMP}@test.local`, password: 'test1234', role: 'user' },
      overrideAccess: true,
    })
    await payload.create({
      collection: 'user-roles',
      data: { user: organizer.id, municipality: muni.id, role: 'organizer' },
      overrideAccess: true,
    })
    await makeEvent('published', {})
    await makeEvent('draft', { isDraft: true })
  })

  afterAll(async () => {
    await payload.delete({ collection: 'events', where: { municipality: { equals: muni.id } }, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'microregions', id: region.id, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'user-roles', where: { user: { equals: organizer.id } }, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'users', id: organizer.id, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'event-categories', id: category.id, overrideAccess: true }).catch(() => {})
    for (const m of [muni, otherMuni]) {
      await payload.delete({ collection: 'municipalities', id: m.id, overrideAccess: true }).catch(() => {})
    }
  })

  it('GET /api/reference: obce, categories and mikroregiony in one cached answer, public fields only', async () => {
    const res = await getReference()
    expect(res.headers.get('Cache-Control')).toMatch(/public, s-maxage=\d+/)
    const data = (await res.json()) as ReferenceData

    const a = data.municipalities.find((m) => m.id === muni.id)
    expect(a).toEqual({ id: muni.id, name: `Public ${STAMP} A`, lat: 49.5661, lng: 15.9403 })
    expect(data.categories.find((c) => c.id === category.id)).toMatchObject({ name: `Public ${STAMP}` })
    expect(data.microregions.find((r) => r.id === region.id)).toEqual({
      id: region.id,
      name: `Public ${STAMP}`,
      mainMunicipality: muni.id,
      municipalities: [muni.id, otherMuni.id],
    })
    // What only the platform reads never travels in the shared answer.
    expect(JSON.stringify(data)).not.toContain('jen pro platformu')
  })

  it('GET /api/events/:id/public: a published event, cached', async () => {
    const res = await publicEvent(ids.published)
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toMatch(/public, s-maxage=\d+/)
    expect(((await res.json()) as { id: number }).id).toBe(ids.published)
  })

  it('a draft, a deleted or a made-up event is not found, and that answer is not cached', async () => {
    for (const id of [ids.draft, 999_999_999, 'abc']) {
      const res = await publicEvent(id)
      expect(res.status).toBe(404)
      expect(res.headers.get('Cache-Control') ?? 'no-store').toBe('no-store')
    }
  })
})
