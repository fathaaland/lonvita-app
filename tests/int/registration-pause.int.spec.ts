// @vitest-environment node
import { getPayload, Payload } from 'payload'
import config from '@/payload.config'

import { describe, it, beforeAll, afterAll, expect } from 'vitest'

import { resetOperationalSwitchesCache } from '@/lib/operational-switches'

let payload: Payload
let municipality: { id: number }
let category: { id: number }
let organizer: { id: number; email: string; role: string }
let participant: { id: number; email: string; role: string }
let paused: { id: number }
let open: { id: number }

const STAMP = Date.now()
const DAY = 24 * 60 * 60 * 1000

const createEvent = (title: string) =>
  payload.create({
    collection: 'events',
    data: {
      title: `${title} ${STAMP}`,
      dateTime: new Date(Date.now() + 7 * DAY).toISOString(),
      locationText: 'Test location',
      lat: 49.5661,
      lng: 15.9403,
      capacity: 10,
      organizer: organizer.id,
      municipality: municipality.id,
      categories: [category.id],
      status: 'active',
      isPaid: false,
      registrationApprovalMode: 'auto',
    } as never,
    context: { skipNotifications: true },
    overrideAccess: true,
  })

/** POST /api/registrations as the participant — through access control, like the app. */
const signUp = (eventId: number) =>
  payload.create({
    collection: 'registrations',
    data: { event: eventId, user: participant.id } as never,
    context: { skipNotifications: true },
    user: participant,
    overrideAccess: false,
  })

describe('Sign-ups paused for one event (Provozní vypínače)', () => {
  beforeAll(async () => {
    payload = await getPayload({ config: await config })
    municipality = await payload.create({
      collection: 'municipalities',
      data: { name: `Test Muni Pause ${STAMP}`, rulesForCreation: 'approved_organizers', lat: 49.5661, lng: 15.9403, eventRadiusKm: 15 },
      overrideAccess: true,
    })
    category = await payload.create({ collection: 'event-categories', data: { name: `Test Category Pause ${STAMP}` }, overrideAccess: true })
    const makeUser = (name: string) =>
      payload.create({
        collection: 'users',
        data: { email: `pause-${name}-${STAMP}@test.local`, password: 'test1234', role: 'user' },
        overrideAccess: true,
      })
    organizer = await makeUser('organizer')
    participant = await makeUser('participant')
    await payload.create({
      collection: 'user-roles',
      data: { user: organizer.id, municipality: municipality.id, role: 'organizer' },
      overrideAccess: true,
    })
    paused = await createEvent('Paused')
    open = await createEvent('Open')
    await payload.updateGlobal({ slug: 'operational-switches', data: { registrationsPausedEvents: [paused.id] } as never, overrideAccess: true })
    resetOperationalSwitchesCache()
  })

  afterAll(async () => {
    await payload.updateGlobal({ slug: 'operational-switches', data: { registrationsPausedEvents: [] } as never, overrideAccess: true })
    resetOperationalSwitchesCache()
    await payload.delete({ collection: 'registrations', where: { user: { equals: participant.id } }, overrideAccess: true })
    for (const id of [paused.id, open.id]) await payload.delete({ collection: 'events', id, overrideAccess: true }).catch(() => {})
    for (const user of [organizer, participant]) await payload.delete({ collection: 'users', id: user.id, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'event-categories', id: category.id, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'municipalities', id: municipality.id, overrideAccess: true }).catch(() => {})
  })

  it('refuses a new registration for the paused event with 503 and a Czech message', async () => {
    await expect(signUp(paused.id)).rejects.toMatchObject({ status: 503, message: expect.stringContaining('pozastavené') })
  })

  it('lets every other event through', async () => {
    const registration = await signUp(open.id)
    expect(registration.id).toBeTruthy()
  })
})
