// @vitest-environment node
import { getPayload, Payload } from 'payload'
import config from '@/payload.config'

import { describe, it, beforeAll, afterAll, expect } from 'vitest'

import { removeAnonymizedFiles } from '@/collections/shared/anonymizeUser'

// A relationship to media takes any media id, so an account's avatar or an event's cover may be
// somebody else's upload. Deleting the account or the event must leave such a photo alone.

let payload: Payload
const STAMP = Date.now()

type TestUser = { id: number; email: string; role: 'admin' | 'user' }

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
)

describe('Cleanup never deletes an upload somebody else still shows (security audit run-3, N2)', () => {
  let muni: { id: number }
  let cat: { id: number }
  let organizer: TestUser
  let alice: TestUser
  let mallory: TestUser
  const userIds: number[] = []
  const mediaIds: number[] = []
  const eventIds: number[] = []

  const makeUser = async (name: string): Promise<TestUser> => {
    const user = await payload.create({
      collection: 'users',
      data: { email: `run3-${name}-${STAMP}@test.local`, password: 'test1234', role: 'user' },
      overrideAccess: true,
    })
    userIds.push(user.id)
    await payload.create({
      collection: 'profiles',
      data: { user: user.id, fullName: `run3 ${name}`, municipality: muni.id, notifyEmail: false },
      overrideAccess: true,
    })
    return user as TestUser
  }

  const uploadMedia = async (alt: string) => {
    const media = await payload.create({
      collection: 'media',
      data: { alt },
      file: { data: PNG, mimetype: 'image/png', name: `run3-${alt}-${STAMP}.png`, size: PNG.length },
      overrideAccess: true,
    })
    mediaIds.push(media.id)
    return media
  }

  const mediaExists = async (id: number) =>
    Boolean(await payload.findByID({ collection: 'media', id, overrideAccess: true }).catch(() => null))

  const profileOf = async (userId: number) =>
    (await payload.find({ collection: 'profiles', where: { user: { equals: userId } }, depth: 0, limit: 1, overrideAccess: true }))
      .docs[0]

  beforeAll(async () => {
    payload = await getPayload({ config: await config })
    muni = await payload.create({
      collection: 'municipalities',
      data: { name: `Test Run3 Muni ${STAMP}`, rulesForCreation: 'approved_organizers', lat: 49.5661, lng: 15.9403, eventRadiusKm: 15 },
      overrideAccess: true,
    })
    cat = await payload.create({ collection: 'event-categories', data: { name: `Test Run3 Cat ${STAMP}` }, overrideAccess: true })
    organizer = await makeUser('organizer')
    alice = await makeUser('alice')
    mallory = await makeUser('mallory')
    await payload.create({
      collection: 'user-roles',
      data: { user: organizer.id, municipality: muni.id, role: 'organizer' },
      overrideAccess: true,
    })
  })

  afterAll(async () => {
    await payload.delete({ collection: 'notifications', where: { user: { in: userIds } }, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'events', where: { id: { in: eventIds } }, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'organizations', where: { owner: { in: userIds } }, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'profiles', where: { user: { in: userIds } }, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'user-roles', where: { user: { in: userIds } }, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'audit-log', where: { actor: { in: userIds } }, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'users', where: { id: { in: userIds } }, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'media', where: { id: { in: mediaIds } }, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'event-categories', id: cat.id, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'municipalities', id: muni.id, overrideAccess: true }).catch(() => {})
  })


  it("an account pointing its avatar at someone's photo and deleting itself leaves the photo", async () => {
    const alicePhoto = await uploadMedia('alice-photo')
    await payload.update({ collection: 'profiles', id: (await profileOf(alice.id))!.id, data: { avatar: alicePhoto.id }, overrideAccess: true })

    // What anonymizeUser hands over for mallory, whose avatar pointed at alice's upload.
    await removeAnonymizedFiles(payload, mallory.id, { mediaIds: [alicePhoto.id], exportIds: [] })
    expect(await mediaExists(alicePhoto.id)).toBe(true)
  })

  it("a deleted event takes its cover along, but not someone's avatar used as one", async () => {
    const bobPhoto = await uploadMedia('used-as-avatar')
    await payload.update({ collection: 'profiles', id: (await profileOf(organizer.id))!.id, data: { avatar: bobPhoto.id }, overrideAccess: true })
    const ownCover = await uploadMedia('own-cover')
    const make = (image: number) =>
      payload.create({
        collection: 'events',
        data: {
          title: `Run3 Draft ${STAMP}`,
          dateTime: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
          locationText: 'Test location',
          lat: 49.5661,
          lng: 15.9403,
          capacity: 10,
          organizer: organizer.id,
          categories: [cat.id],
          municipality: muni.id,
          status: 'active',
          isPaid: false,
          registrationApprovalMode: 'manual',
          image,
        },
        overrideAccess: true,
      })
    const borrowing = await make(bobPhoto.id)
    const owning = await make(ownCover.id)
    await payload.delete({ collection: 'events', id: borrowing.id, overrideAccess: true })
    await payload.delete({ collection: 'events', id: owning.id, overrideAccess: true })

    expect(await mediaExists(bobPhoto.id)).toBe(true)
    expect(await mediaExists(ownCover.id)).toBe(false)
  })

  it('an upload nobody shows is still removed', async () => {
    const orphan = await uploadMedia('orphan')
    await removeAnonymizedFiles(payload, mallory.id, { mediaIds: [orphan.id], exportIds: [] })
    expect(await mediaExists(orphan.id)).toBe(false)
  })
})
