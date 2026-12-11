// @vitest-environment node
// Node environment: the cover upload — Payload's file-type detection rejects jsdom's Uint8Array.
import { getPayload, Payload } from 'payload'
import sharp from 'sharp'
import config from '@/payload.config'

import { describe, it, beforeAll, afterAll, expect } from 'vitest'

import { GET } from '@/app/api/events/upcoming/route'

// The home page's listing (GET /api/events/upcoming) — cached on the CDN for everybody, so it must
// only ever hold what a signed-out visitor may see: published, upcoming, not cancelled events.

let payload: Payload

const STAMP = Date.now()
const DAY = 24 * 60 * 60 * 1000

describe('The upcoming-events listing (GET /api/events/upcoming)', () => {
  let muni: { id: number }
  let otherMuni: { id: number }
  let category: { id: number }
  let organizer: { id: number }
  let cover: { id: number }
  const ids: Record<string, number> = {}

  const makeEvent = async (name: string, data: Record<string, unknown>) => {
    const event = await payload.create({
      collection: 'events',
      data: {
        title: `Upcoming ${STAMP} ${name}`,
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

  const list = async (query = '') => {
    const res = await GET(new Request(`http://localhost/api/events/upcoming${query}`))
    const body = (await res.json()) as { docs: { id: number }[] }
    return { res, ids: body.docs.map((d) => d.id) }
  }

  beforeAll(async () => {
    payload = await getPayload({ config: await config })
    const makeMuni = (name: string) =>
      payload.create({
        collection: 'municipalities',
        data: {
          name: `Upcoming ${STAMP} ${name}`,
          rulesForCreation: 'approved_organizers',
          lat: 49.5661,
          lng: 15.9403,
          eventRadiusKm: 15,
        } as never,
        overrideAccess: true,
      })
    muni = await makeMuni('A')
    otherMuni = await makeMuni('B')
    category = await payload.create({
      collection: 'event-categories',
      data: { name: `Upcoming ${STAMP}` },
      overrideAccess: true,
    })
    organizer = await payload.create({
      collection: 'users',
      data: { email: `upcoming-${STAMP}@test.local`, password: 'test1234', role: 'user' },
      overrideAccess: true,
    })
    for (const m of [muni, otherMuni]) {
      await payload.create({
        collection: 'user-roles',
        data: { user: organizer.id, municipality: m.id, role: 'organizer' },
        overrideAccess: true,
      })
    }

    const jpeg = await sharp({ create: { width: 64, height: 32, channels: 3, background: '#3a7' } })
      .jpeg()
      .toBuffer()
    cover = await payload.create({
      collection: 'media',
      data: { alt: 'Obálka' },
      file: { data: jpeg, mimetype: 'image/jpeg', name: `upcoming-${STAMP}.jpg`, size: jpeg.length },
      overrideAccess: true,
    })

    await makeEvent('published', { image: cover.id })
    await makeEvent('draft', { isDraft: true })
    await makeEvent('cancelled', { status: 'cancelled' })
    await makeEvent('other-obec', { municipality: otherMuni.id })
  })

  afterAll(async () => {
    await payload.delete({ collection: 'media', id: cover.id, overrideAccess: true }).catch(() => {})
    await payload
      .delete({ collection: 'events', where: { municipality: { in: [muni.id, otherMuni.id] } }, overrideAccess: true })
      .catch(() => {})
    await payload
      .delete({ collection: 'user-roles', where: { user: { equals: organizer.id } }, overrideAccess: true })
      .catch(() => {})
    await payload.delete({ collection: 'users', id: organizer.id, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'event-categories', id: category.id, overrideAccess: true }).catch(() => {})
    await payload
      .delete({ collection: 'municipalities', where: { id: { in: [muni.id, otherMuni.id] } }, overrideAccess: true })
      .catch(() => {})
  })

  it('lists the published events of the asked municipalities, no drafts or cancelled ones', async () => {
    const { ids: listed } = await list(`?municipality=${muni.id}`)
    expect(listed).toContain(ids.published)
    expect(listed).not.toContain(ids.draft)
    expect(listed).not.toContain(ids.cancelled)
    expect(listed).not.toContain(ids['other-obec'])

    const both = await list(`?municipality=${otherMuni.id}&municipality=${muni.id}`)
    expect(both.ids).toEqual(expect.arrayContaining([ids.published, ids['other-obec']]))
  })

  it('lists every municipality without a filter', async () => {
    const { ids: listed } = await list()
    expect(listed).toEqual(expect.arrayContaining([ids.published, ids['other-obec']]))
    expect(listed).not.toContain(ids.draft)
  })

  it('answers an invalid filter with nothing rather than every municipality', async () => {
    const { ids: listed } = await list('?municipality=abc')
    expect(listed).toEqual([])
  })

  it('carries what an event card reads of its relations, and no more of them', async () => {
    const res = await GET(new Request(`http://localhost/api/events/upcoming?municipality=${muni.id}`))
    const { docs } = (await res.json()) as { docs: Record<string, unknown>[] }
    const event = docs.find((d) => d.id === ids.published)!
    const asId = (value: unknown) => (value && typeof value === 'object' ? (value as { id: unknown }).id : value)
    // Still the related ids the card maps (queries mapEvent) …
    expect(asId(event.organizer)).toBe(organizer.id)
    expect(asId(event.municipality)).toBe(muni.id)
    expect((event.categories as unknown[]).map(asId)).toEqual([category.id])
    // … but not the related documents' other fields.
    if (event.organizer && typeof event.organizer === 'object') {
      expect(Object.keys(event.organizer as object)).not.toContain('email')
      expect(Object.keys(event.organizer as object)).not.toContain('fullName')
    }
    if (event.municipality && typeof event.municipality === 'object') {
      expect(Object.keys(event.municipality as object)).not.toContain('lat')
    }
    // The cover's URLs — computed from filename and prefix, so a select without them nulls the URL.
    const image = event.image as { url?: string | null; sizes?: { display?: { url?: string | null } } }
    expect(image.url).toEqual(expect.stringContaining('upcoming-'))
    expect(image.sizes?.display?.url).toEqual(expect.stringContaining('upcoming-'))
    // The event's own fields are all there.
    expect(event).toMatchObject({ title: expect.any(String), locationText: 'Náves', capacity: 10 })
  })

  it('is cacheable on the CDN', async () => {
    const { res } = await list(`?municipality=${muni.id}`)
    expect(res.headers.get('Cache-Control')).toContain('s-maxage=')
  })
})
