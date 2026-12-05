// @vitest-environment node
import { createLocalReq, getPayload, Payload } from 'payload'
import config from '@/payload.config'

import { describe, it, beforeAll, afterAll, expect } from 'vitest'

import { FORCE_DELETE_CONTEXT } from '@/collections/shared/forceDelete'

// The superadmin's "Smazat natrvalo" (api/superadmin/force-delete): what a plain delete refuses —
// an obec with an event ahead, an account that organizes events — goes along, and only for a
// platform admin.

let payload: Payload
const STAMP = Date.now()
const DAY = 24 * 60 * 60 * 1000
type TestUser = { id: number; email: string; role: 'admin' | 'user' }

const users: TestUser[] = []
const municipalityIds: number[] = []
let category: { id: number }
let admin: TestUser

const createUser = async (name: string, role: 'admin' | 'user' = 'user') => {
  const user = (await payload.create({
    collection: 'users',
    data: { email: `force-${name}-${STAMP}@test.local`, password: 'test1234', role },
    overrideAccess: true,
  })) as TestUser
  users.push(user)
  return user
}

const createObec = async (name: string) => {
  const obec = await payload.create({
    collection: 'municipalities',
    data: { name: `Force ${name} ${STAMP}`, rulesForCreation: 'approved_organizers', lat: 49.5, lng: 15.9, eventRadiusKm: 15 },
    overrideAccess: true,
  })
  municipalityIds.push(obec.id)
  return obec
}

const createEvent = async (organizer: TestUser, obec: { id: number }) => {
  await payload.create({
    collection: 'user-roles',
    data: { user: organizer.id, municipality: obec.id, role: 'organizer' },
    overrideAccess: true,
  })
  return payload.create({
    collection: 'events',
    data: {
      title: `Force event ${STAMP}`,
      dateTime: new Date(Date.now() + 2 * DAY).toISOString(),
      locationText: 'Náves',
      lat: 49.5,
      lng: 15.9,
      capacity: 10,
      organizer: organizer.id,
      municipality: obec.id,
      categories: [category.id],
      status: 'active',
      isPaid: false,
      registrationApprovalMode: 'manual',
    },
    overrideAccess: true,
    context: { skipNotifications: true },
  })
}

const forceReq = (user: TestUser) =>
  createLocalReq({ user: { ...user, collection: 'users' } as never, context: { [FORCE_DELETE_CONTEXT]: true } }, payload)

beforeAll(async () => {
  payload = await getPayload({ config: await config })
  category = await payload.create({ collection: 'event-categories', data: { name: `Force category ${STAMP}` }, overrideAccess: true })
  admin = await createUser('admin', 'admin')
})

afterAll(async () => {
  for (const id of municipalityIds) {
    await payload.db.updateMany({ collection: 'events', where: { municipality: { equals: id } }, data: { status: 'cancelled' } }).catch(() => {})
    await payload.delete({ collection: 'municipalities', id, overrideAccess: true }).catch(() => {})
  }
  const userIds = users.map((u) => u.id)
  await payload.delete({ collection: 'notifications', where: { user: { in: userIds } }, overrideAccess: true }).catch(() => {})
  await payload.delete({ collection: 'users', where: { id: { in: userIds } }, overrideAccess: true }).catch(() => {})
  await payload.delete({ collection: 'event-categories', id: category.id, overrideAccess: true }).catch(() => {})
})

describe('Superadmin force delete', () => {
  it('takes an obec with an upcoming event — only for a platform admin', async () => {
    const obec = await createObec('obec')
    const organizer = await createUser('obec-organizer')
    const event = await createEvent(organizer, obec)

    // The flag alone, without a platform admin behind it, widens nothing.
    const stranger = await createUser('stranger')
    await expect(
      payload.delete({ collection: 'municipalities', id: obec.id, overrideAccess: true, req: await forceReq(stranger) }),
    ).rejects.toThrow(/nadcházejících akcí/)

    await payload.delete({ collection: 'municipalities', id: obec.id, overrideAccess: true, req: await forceReq(admin) })
    const [obce, events] = await Promise.all([
      payload.count({ collection: 'municipalities', where: { id: { equals: obec.id } }, overrideAccess: true }),
      payload.count({ collection: 'events', where: { id: { equals: event.id } }, overrideAccess: true }),
    ])
    expect(obce.totalDocs).toBe(0)
    expect(events.totalDocs).toBe(0)
  })

  it('takes an account that organizes events, with its events', async () => {
    const obec = await createObec('user')
    const organizer = await createUser('organizer')
    const event = await createEvent(organizer, obec)

    await expect(payload.delete({ collection: 'users', id: organizer.id, overrideAccess: true })).rejects.toThrow(/pořadatelem/)

    await payload.delete({ collection: 'users', id: organizer.id, overrideAccess: true, req: await forceReq(admin) })
    const [accounts, events] = await Promise.all([
      payload.count({ collection: 'users', where: { id: { equals: organizer.id } }, overrideAccess: true }),
      payload.count({ collection: 'events', where: { id: { equals: event.id } }, overrideAccess: true }),
    ])
    expect(accounts.totalDocs).toBe(0)
    expect(events.totalDocs).toBe(0)
  })
})
