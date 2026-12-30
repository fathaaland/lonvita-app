import { getPayload, Payload } from 'payload'
import config from '@/payload.config'

import { describe, it, beforeAll, afterAll, expect } from 'vitest'
import { acceptOrganizerTerms } from '../helpers/organizerTerms'

// Oblíbené (Favorites) — a person's own bookmarks: always theirs whatever the body says, one per
// event, never of an event they can't see, invisible to everybody else, gone with the event.

let payload: Payload

const STAMP = Date.now()
const DAY = 24 * 60 * 60 * 1000

type TestUser = { id: number; email: string; role: string }

describe('Favorites', () => {
  let muni: { id: number }
  let category: { id: number }
  let organizer: TestUser
  let resident: TestUser
  let other: TestUser
  let publishedId: number
  let draftId: number
  const users: TestUser[] = []

  const makeUser = async (name: string) => {
    const user = (await payload.create({
      collection: 'users',
      data: { email: `fav-${name}-${STAMP}@test.local`, password: 'test1234', role: 'user' },
      overrideAccess: true,
    })) as TestUser
    users.push(user)
    await acceptOrganizerTerms(payload, user.id)
    return user
  }

  const createEvent = async (isDraft: boolean) =>
    (
      await payload.create({
        collection: 'events',
        data: {
          title: `Fav ${STAMP} ${Math.random()}`,
          dateTime: new Date(Date.now() + 5 * DAY).toISOString(),
          locationText: 'Náves',
          lat: 49.5661,
          lng: 15.9403,
          capacity: 10,
          organizer: organizer.id,
          municipality: muni.id,
          categories: [category.id],
          isPaid: false,
          isDraft,
          registrationApprovalMode: 'auto',
        } as never,
        user: organizer,
        overrideAccess: false,
      })
    ).id

  const save = (user: TestUser, event: number, data: Record<string, unknown> = {}) =>
    payload.create({ collection: 'favorites', data: { event, ...data } as never, user, overrideAccess: false })

  beforeAll(async () => {
    payload = await getPayload({ config: await config })
    muni = await payload.create({
      collection: 'municipalities',
      data: { name: `Fav ${STAMP}`, rulesForCreation: 'approved_organizers', lat: 49.5661, lng: 15.9403, eventRadiusKm: 15 },
      overrideAccess: true,
    })
    category = await payload.create({ collection: 'event-categories', data: { name: `Fav ${STAMP}` }, overrideAccess: true })
    organizer = await makeUser('organizer')
    resident = await makeUser('resident')
    other = await makeUser('other')
    await payload.create({
      collection: 'user-roles',
      data: { user: organizer.id, municipality: muni.id, role: 'organizer' },
      overrideAccess: true,
    })
    publishedId = await createEvent(false)
    draftId = await createEvent(true)
  })

  afterAll(async () => {
    const userIds = users.map((u) => u.id)
    await payload.delete({ collection: 'favorites', where: { user: { in: userIds } }, overrideAccess: true }).catch(() => {})
    await payload
      .delete({ collection: 'events', where: { municipality: { equals: muni.id } }, overrideAccess: true })
      .catch(() => {})
    await payload.delete({ collection: 'user-roles', where: { user: { in: userIds } }, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'users', where: { id: { in: userIds } }, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'event-categories', id: category.id, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'municipalities', id: muni.id, overrideAccess: true }).catch(() => {})
  })

  it("is always the caller's own, whoever the body names", async () => {
    const fav = await save(resident, publishedId, { user: other.id })
    const userId = typeof fav.user === 'object' ? fav.user.id : fav.user
    expect(userId).toBe(resident.id)
  })

  it('is kept once per event — saving it again is a conflict', async () => {
    await expect(save(resident, publishedId)).rejects.toMatchObject({ status: 409 })
  })

  it("can't bookmark an event the person can't see (somebody's draft)", async () => {
    await expect(save(resident, draftId)).rejects.toMatchObject({ status: 404 })
  })

  it('is read and removed by its owner alone', async () => {
    const theirs = await payload.find({
      collection: 'favorites',
      where: { event: { equals: publishedId } },
      user: other,
      overrideAccess: false,
    })
    expect(theirs.totalDocs).toBe(0)
    const mine = await payload.find({
      collection: 'favorites',
      where: { event: { equals: publishedId } },
      user: resident,
      overrideAccess: false,
    })
    expect(mine.totalDocs).toBe(1)
    const removedByOther = await payload.delete({
      collection: 'favorites',
      where: { id: { equals: mine.docs[0].id } },
      user: other,
      overrideAccess: false,
    })
    expect(removedByOther.docs).toHaveLength(0)
  })

  it('goes away with the event', async () => {
    const eventId = await createEvent(false)
    await save(other, eventId)
    await payload.delete({ collection: 'events', id: eventId, overrideAccess: true })
    const left = await payload.find({ collection: 'favorites', where: { event: { equals: eventId } }, overrideAccess: true })
    expect(left.totalDocs).toBe(0)
  })
})
