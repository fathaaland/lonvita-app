import { getPayload, Payload } from 'payload'
import config from '@/payload.config'

import { describe, it, beforeAll, afterAll, expect } from 'vitest'
import { acceptOrganizerTerms } from '../helpers/organizerTerms'

// These tests exercise real access-control functions (overrideAccess: false, a real
// `user` passed in) — not the Local API's default overrideAccess: true, which would
// silently skip the exact isolation logic this suite exists to catch regressions in.

let payload: Payload

let municipalityA: { id: number }
let municipalityB: { id: number }
let adminOfA: { id: number; email: string; role: string }
let plainUserA: { id: number; email: string; role: string }
let category: { id: number }
let eventInA: { id: number }
let eventInB: { id: number }

const STAMP = Date.now()

describe('Multi-tenant isolation (brief §A1 — "kde jsou hrany")', () => {
  beforeAll(async () => {
    const payloadConfig = await config
    payload = await getPayload({ config: payloadConfig })

    municipalityA = await payload.create({
      collection: 'municipalities',
      data: {
        name: `Test Muni A ${STAMP}`,
        rulesForCreation: 'approved_organizers',
        lat: 49.5661,
        lng: 15.9403,
        eventRadiusKm: 15,
      },
      overrideAccess: true,
    })
    municipalityB = await payload.create({
      collection: 'municipalities',
      data: {
        name: `Test Muni B ${STAMP}`,
        rulesForCreation: 'approved_organizers',
        lat: 49.5661,
        lng: 15.9403,
        eventRadiusKm: 15,
      },
      overrideAccess: true,
    })

    adminOfA = await payload.create({
      collection: 'users',
      data: { email: `admin-a-${STAMP}@test.local`, password: 'test1234', role: 'user' },
      overrideAccess: true,
    })
    plainUserA = await payload.create({
      collection: 'users',
      data: { email: `plain-a-${STAMP}@test.local`, password: 'test1234', role: 'user' },
      overrideAccess: true,
    })
    await payload.create({
      collection: 'user-roles',
      data: { user: adminOfA.id, municipality: municipalityA.id, role: 'municipality_admin' },
      overrideAccess: true,
    })
    // The fixture events below are filed under plainUserA, and an event's organizer always holds
    // the role in its obec (Events.requireOrganizerRole). "organizer" still isn't an admin — which
    // is exactly what the delete assertions below are about.
    for (const municipality of [municipalityA, municipalityB]) {
      await payload.create({
        collection: 'user-roles',
        data: { user: plainUserA.id, municipality: municipality.id, role: 'organizer' },
        overrideAccess: true,
      })
    }

    category = await payload.create({
      collection: 'event-categories',
      data: { name: `Test Category Isolation ${STAMP}` },
      overrideAccess: true,
    })

    const baseEventData = {
      title: `Test Event ${STAMP}`,
      dateTime: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      locationText: 'Test location',
      lat: 49.5661,
      lng: 15.9403,
      capacity: 10,
      organizer: plainUserA.id,
      categories: [category.id],
      status: 'active' as const,
      isPaid: false,
      registrationApprovalMode: 'manual' as const,
    }
    eventInA = await payload.create({
      collection: 'events',
      data: { ...baseEventData, municipality: municipalityA.id },
      overrideAccess: true,
    })
    eventInB = await payload.create({
      collection: 'events',
      data: { ...baseEventData, municipality: municipalityB.id },
      overrideAccess: true,
    })
  })

  afterAll(async () => {
    await payload.delete({ collection: 'events', id: eventInA.id, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'events', id: eventInB.id, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'event-categories', id: category.id, overrideAccess: true }).catch(() => {})
    await payload
      .delete({ collection: 'user-roles', where: { user: { equals: adminOfA.id } }, overrideAccess: true })
      .catch(() => {})
    await payload
      .delete({ collection: 'user-roles', where: { user: { equals: plainUserA.id } }, overrideAccess: true })
      .catch(() => {})
    await payload.delete({ collection: 'users', id: adminOfA.id, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'users', id: plainUserA.id, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'municipalities', id: municipalityA.id, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'municipalities', id: municipalityB.id, overrideAccess: true }).catch(() => {})
  })

  it("a municipality admin of A cannot delete B's event", async () => {
    await expect(
      payload.delete({
        collection: 'events',
        id: eventInB.id,
        user: adminOfA,
        overrideAccess: false,
      }),
    ).rejects.toThrow()
  })

  it('a non-admin cannot delete an event, not even the one they organize themselves', async () => {
    await expect(
      payload.delete({
        collection: 'events',
        id: eventInA.id,
        user: plainUserA,
        overrideAccess: false,
      }),
    ).rejects.toThrow()
  })

  it("a municipality admin of A can delete A's own event — once it's cancelled, so its registrants hear", async () => {
    await expect(
      payload.delete({ collection: 'events', id: eventInA.id, user: adminOfA, overrideAccess: false }),
    ).rejects.toThrow(/nejdřív zrušte/)

    await payload.update({
      collection: 'events',
      id: eventInA.id,
      data: { status: 'cancelled' },
      user: adminOfA,
      overrideAccess: false,
    })
    // Cancelling by status alone takes it down and announces it all the same.
    const cancelled = await payload.findByID({ collection: 'events', id: eventInA.id, overrideAccess: true })
    expect(cancelled.deletedAt).toBeTruthy()

    const result = await payload.delete({
      collection: 'events',
      id: eventInA.id,
      user: adminOfA,
      overrideAccess: false,
    })
    expect(result.id).toBe(eventInA.id)
  })

  it('an admin of municipality A cannot also become municipality_admin of B', async () => {
    await expect(
      payload.create({
        collection: 'user-roles',
        data: { user: adminOfA.id, municipality: municipalityB.id, role: 'municipality_admin' },
        overrideAccess: true,
      }),
    ).rejects.toThrow()
  })

  it('municipality A can have a second, different admin', async () => {
    const secondAdminOfA = await payload.create({
      collection: 'users',
      data: { email: `admin-a2-${STAMP}@test.local`, password: 'test1234', role: 'user' },
      overrideAccess: true,
    })
    const role = await payload.create({
      collection: 'user-roles',
      data: { user: secondAdminOfA.id, municipality: municipalityA.id, role: 'municipality_admin' },
      overrideAccess: true,
    })
    expect(role.id).toBeDefined()

    await payload.delete({ collection: 'user-roles', id: role.id, overrideAccess: true })
    await payload.delete({ collection: 'users', id: secondAdminOfA.id, overrideAccess: true })
  })

  it('rejects "anyone" as a rulesForCreation value (task 5 — security, mode removed entirely)', async () => {
    await expect(
      payload.create({
        collection: 'municipalities',
        data: {
          name: `Anyone Rule Muni ${STAMP}`,
          // @ts-expect-error — "anyone" was removed from the select's options entirely.
          rulesForCreation: 'anyone',
          lat: 49.5661,
          lng: 15.9403,
        },
        overrideAccess: true,
      }),
    ).rejects.toThrow()
  })

  it("a municipality admin of A cannot create an event in B (task 5 — no cross-obec creation, whatever B's rule)", async () => {
    await expect(
      payload.create({
        collection: 'events',
        data: {
          title: `Cross-obec attempt ${STAMP}`,
          dateTime: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
          locationText: 'Test location',
          lat: 49.5661,
          lng: 15.9403,
          capacity: 10,
          organizer: adminOfA.id,
          municipality: municipalityB.id,
          categories: [category.id],
          status: 'active',
          isPaid: false,
          registrationApprovalMode: 'manual',
        },
        user: adminOfA,
        overrideAccess: false,
      }),
    ).rejects.toThrow()
  })
})

describe('Municipality name uniqueness (task 1 — no re-founding an obec)', () => {
  let muni: { id: number; name: string }

  beforeAll(async () => {
    const payloadConfig = await config
    payload = await getPayload({ config: payloadConfig })

    muni = await payload.create({
      collection: 'municipalities',
      data: {
        name: `Unique Muni ${STAMP}`,
        rulesForCreation: 'approved_organizers',
        lat: 49.5661,
        lng: 15.9403,
        eventRadiusKm: 15,
      },
      overrideAccess: true,
    })
  })

  afterAll(async () => {
    await payload.delete({ collection: 'municipalities', id: muni.id, overrideAccess: true }).catch(() => {})
  })

  it('rejects a second municipality with the same name (different case, padded)', async () => {
    await expect(
      payload.create({
        collection: 'municipalities',
        data: {
          name: `  unique muni ${STAMP}  `,
          rulesForCreation: 'approved_organizers',
          lat: 50.1,
          lng: 16.1,
          eventRadiusKm: 15,
        },
        overrideAccess: true,
      }),
    ).rejects.toThrow()
  })

  it('allows updating the same municipality without tripping its own duplicate check', async () => {
    const updated = await payload.update({
      collection: 'municipalities',
      id: muni.id,
      data: { description: 'updated' },
      overrideAccess: true,
    })
    expect(updated.id).toBe(muni.id)
  })

  it('allows a differently-named municipality', async () => {
    const other = await payload.create({
      collection: 'municipalities',
      data: {
        name: `Other Muni ${STAMP}`,
        rulesForCreation: 'approved_organizers',
        lat: 50.2,
        lng: 16.2,
        eventRadiusKm: 15,
      },
      overrideAccess: true,
    })
    expect(other.id).toBeDefined()
    await payload.delete({ collection: 'municipalities', id: other.id, overrideAccess: true })
  })
})

describe('Consents ownership (GDPR foundation, brief §A3)', () => {
  let userOne: { id: number; email: string; role: string }
  let userTwo: { id: number; email: string; role: string }
  let userOneConsent: { id: number }

  beforeAll(async () => {
    const payloadConfig = await config
    payload = await getPayload({ config: payloadConfig })

    userOne = await payload.create({
      collection: 'users',
      data: { email: `consent-one-${STAMP}@test.local`, password: 'test1234', role: 'user' },
      overrideAccess: true,
    })
    userTwo = await payload.create({
      collection: 'users',
      data: { email: `consent-two-${STAMP}@test.local`, password: 'test1234', role: 'user' },
      overrideAccess: true,
    })
    userOneConsent = await payload.create({
      collection: 'consents',
      data: { user: userOne.id, type: 'platform_terms', version: '1.0', grantedAt: new Date().toISOString() },
      overrideAccess: true,
    })
  })

  afterAll(async () => {
    await payload
      .delete({ collection: 'consents', where: { user: { equals: userOne.id } }, overrideAccess: true })
      .catch(() => {})
    await payload.delete({ collection: 'users', id: userOne.id, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'users', id: userTwo.id, overrideAccess: true }).catch(() => {})
  })

  it("a user cannot read another user's consent rows", async () => {
    const result = await payload.find({
      collection: 'consents',
      where: { id: { equals: userOneConsent.id } },
      user: userTwo,
      overrideAccess: false,
    })
    expect(result.docs).toHaveLength(0)
  })

  it('a user can read their own consent rows', async () => {
    const result = await payload.find({
      collection: 'consents',
      where: { id: { equals: userOneConsent.id } },
      user: userOne,
      overrideAccess: false,
    })
    expect(result.docs).toHaveLength(1)
  })

  it("a user cannot create a consent row attributed to someone else's account", async () => {
    await expect(
      payload.create({
        collection: 'consents',
        data: { user: userOne.id, type: 'marketing', version: '1.0', grantedAt: new Date().toISOString() },
        user: userTwo,
        overrideAccess: false,
      }),
    ).rejects.toThrow()
  })
})

describe("Event categories are the platform admin's to manage", () => {
  let user: { id: number; email: string; role: string }
  let superadmin: { id: number; email: string; role: string }
  let category: { id: number; name: string }

  beforeAll(async () => {
    const payloadConfig = await config
    payload = await getPayload({ config: payloadConfig })
    user = await payload.create({
      collection: 'users',
      data: { email: `category-user-${STAMP}@test.local`, password: 'test1234', role: 'user' },
      overrideAccess: true,
    })
    superadmin = await payload.create({
      collection: 'users',
      data: { email: `category-admin-${STAMP}@test.local`, password: 'test1234', role: 'admin' },
      overrideAccess: true,
    })
    category = await payload.create({
      collection: 'event-categories',
      data: { name: `Category ${STAMP}` },
      overrideAccess: true,
    })
  })

  afterAll(async () => {
    await payload
      .delete({
        collection: 'event-categories',
        where: { name: { like: `${STAMP}` } },
        overrideAccess: true,
      })
      .catch(() => {})
    await payload.delete({ collection: 'users', id: user.id, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'users', id: superadmin.id, overrideAccess: true }).catch(() => {})
  })

  it('anyone may read them, signed out too', async () => {
    const result = await payload.find({
      collection: 'event-categories',
      where: { id: { equals: category.id } },
      overrideAccess: false,
    })
    expect(result.docs).toHaveLength(1)
  })

  it('a signed-in user cannot create, rename or delete one', async () => {
    await expect(
      payload.create({
        collection: 'event-categories',
        data: { name: `Spam ${STAMP}` },
        user,
        overrideAccess: false,
      }),
    ).rejects.toThrow()
    await expect(
      payload.update({
        collection: 'event-categories',
        id: category.id,
        data: { name: `Renamed ${STAMP}` },
        user,
        overrideAccess: false,
      }),
    ).rejects.toThrow()
    await expect(
      payload.delete({
        collection: 'event-categories',
        id: category.id,
        user,
        overrideAccess: false,
      }),
    ).rejects.toThrow()

    const unchanged = await payload.findByID({
      collection: 'event-categories',
      id: category.id,
      overrideAccess: true,
    })
    expect(unchanged.name).toBe(category.name)
  })

  it('a platform admin can', async () => {
    const renamed = await payload.update({
      collection: 'event-categories',
      id: category.id,
      data: { name: `Admin renamed ${STAMP}` },
      user: superadmin,
      overrideAccess: false,
    })
    expect(renamed.name).toBe(`Admin renamed ${STAMP}`)
  })
})

describe("Volunteer pool fields are the volunteer's own (Profiles)", () => {
  let muniA: { id: number }
  let muniB: { id: number }
  let volunteerA: { id: number; email: string; role: string }
  let adminA: { id: number; email: string; role: string }
  let adminB: { id: number; email: string; role: string }
  let homeless: { id: number; email: string; role: string }
  let volunteerProfile: { id: number }
  let homelessProfile: { id: number }

  beforeAll(async () => {
    const payloadConfig = await config
    payload = await getPayload({ config: payloadConfig })

    muniA = await payload.create({
      collection: 'municipalities',
      data: {
        name: `Test Volunteer Muni A ${STAMP}`,
        rulesForCreation: 'approved_organizers',
        lat: 49.5661,
        lng: 15.9403,
        eventRadiusKm: 15,
      },
      overrideAccess: true,
    })
    muniB = await payload.create({
      collection: 'municipalities',
      data: {
        name: `Test Volunteer Muni B ${STAMP}`,
        rulesForCreation: 'approved_organizers',
        lat: 49.5661,
        lng: 15.9403,
        eventRadiusKm: 15,
      },
      overrideAccess: true,
    })

    const makeUser = (name: string) =>
      payload.create({
        collection: 'users',
        data: { email: `${name}-${STAMP}@test.local`, password: 'test1234', role: 'user' },
        overrideAccess: true,
      })
    volunteerA = await makeUser('volunteer-a')
    adminA = await makeUser('vol-admin-a')
    adminB = await makeUser('vol-admin-b')
    homeless = await makeUser('vol-homeless')

    await payload.create({
      collection: 'user-roles',
      data: { user: adminA.id, municipality: muniA.id, role: 'municipality_admin' },
      overrideAccess: true,
    })
    await payload.create({
      collection: 'user-roles',
      data: { user: adminB.id, municipality: muniB.id, role: 'municipality_admin' },
      overrideAccess: true,
    })

    volunteerProfile = await payload.create({
      collection: 'profiles',
      data: {
        user: volunteerA.id,
        fullName: 'Volunteer A',
        municipality: muniA.id,
        isVolunteer: true,
        volunteerFocus: ['akce'],
        volunteerNote: 'Mám auto',
        volunteerAllowEmail: true,
        volunteerContactEmail: 'volunteer-a@test.local',
        volunteerMunicipality: muniA.id,
      },
      overrideAccess: true,
    })
    homelessProfile = await payload.create({
      collection: 'profiles',
      data: { user: homeless.id, fullName: 'Bez obce' },
      overrideAccess: true,
    })
  })

  afterAll(async () => {
    const userIds = [volunteerA.id, adminA.id, adminB.id, homeless.id]
    await payload.delete({ collection: 'profiles', where: { user: { in: userIds } }, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'user-roles', where: { user: { in: userIds } }, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'users', where: { id: { in: userIds } }, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'municipalities', id: muniA.id, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'municipalities', id: muniB.id, overrideAccess: true }).catch(() => {})
  })

  const readProfileAs = (user: { id: number; email: string; role: string }) =>
    payload.findByID({ collection: 'profiles', id: volunteerProfile.id, user, overrideAccess: false })

  it("nobody but the volunteer reads the raw volunteer fields — not even the obec's admin", async () => {
    const profile = await readProfileAs(adminA)
    expect(profile.fullName).toBe('Volunteer A')
    expect(profile.isVolunteer).toBeUndefined()
    expect(profile.volunteerFocus).toBeUndefined()
    expect(profile.volunteerContactEmail).toBeUndefined()
    // Another obec's admin doesn't read the profile at all (Profiles canReadProfile).
    await expect(readProfileAs(adminB)).rejects.toThrow()
  })

  it("an admin can't list volunteers by filtering on isVolunteer", async () => {
    await expect(
      payload.find({
        collection: 'profiles',
        where: { isVolunteer: { equals: true } },
        user: adminA,
        overrideAccess: false,
      }),
    ).rejects.toThrow()
  })

  it('the volunteer sees their own volunteer fields', async () => {
    const profile = await readProfileAs(volunteerA)
    expect(profile.isVolunteer).toBe(true)
    expect(profile.volunteerNote).toBe('Mám auto')
  })

  it('someone without an obec can join the pool too — it is one for the whole platform', async () => {
    const joined = await payload.update({
      collection: 'profiles',
      id: homelessProfile.id,
      data: {
        isVolunteer: true,
        volunteerMunicipality: muniB.id,
        volunteerFocus: ['it'],
        volunteerAllowPhone: true,
        volunteerContactPhone: '+420 777 123 456',
      },
      user: homeless,
      overrideAccess: false,
    })
    expect(joined.isVolunteer).toBe(true)
    expect(joined.volunteerSince).toBeTruthy()
  })

  it('joining needs an obec to help in, and at least one channel with its contact', async () => {
    const join = (data: Record<string, unknown>) =>
      payload.update({
        collection: 'profiles',
        id: homelessProfile.id,
        data: { isVolunteer: true, ...data },
        user: homeless,
        overrideAccess: false,
      })
    await expect(join({ volunteerMunicipality: null })).rejects.toThrow(/obec/)
    await expect(join({ volunteerAllowEmail: false, volunteerAllowPhone: false })).rejects.toThrow(/oslovit/)
    await expect(join({ volunteerAllowPhone: true, volunteerContactPhone: '' })).rejects.toThrow(/telefon/)
    await expect(
      join({ volunteerAllowPhone: false, volunteerAllowEmail: true, volunteerContactEmail: 'neni-email' }),
    ).rejects.toThrow(/e-mail/)
  })

  it('changing the obec keeps a volunteer in the pool', async () => {
    const updated = await payload.update({
      collection: 'profiles',
      id: volunteerProfile.id,
      data: { municipality: null },
      user: volunteerA,
      overrideAccess: false,
    })
    expect(updated.isVolunteer).toBe(true)
  })
})

describe('Spolupořadatelé are organizations from the same obec (Events resolveOrganizations)', () => {
  let muniA: { id: number }
  let muniB: { id: number }
  let cat: { id: number }
  let adminA: { id: number; email: string; role: string }
  let pubOrganizerA: { id: number; email: string; role: string }
  let residentA: { id: number; email: string; role: string }
  let organizerB: { id: number; email: string; role: string }
  const eventIds: number[] = []

  const organizationOf = async (user: { id: number }, municipality: { id: number }) => {
    const found = await payload.find({
      collection: 'organizations',
      where: { and: [{ owner: { equals: user.id } }, { municipality: { equals: municipality.id } }] },
      depth: 0,
      limit: 1,
      overrideAccess: true,
    })
    return found.docs[0]
  }

  const eventData = (coOrganizations: number[], organizer: { id: number } = adminA) => ({
    title: `Co-organizer Event ${STAMP}`,
    dateTime: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    locationText: 'Test location',
    lat: 49.5661,
    lng: 15.9403,
    capacity: 10,
    organizer: organizer.id,
    coOrganizations,
    categories: [cat.id],
    municipality: muniA.id,
    status: 'active' as const,
    isPaid: false,
    registrationApprovalMode: 'manual' as const,
  })

  beforeAll(async () => {
    const payloadConfig = await config
    payload = await getPayload({ config: payloadConfig })

    muniA = await payload.create({
      collection: 'municipalities',
      data: {
        name: `Test CoOrg Muni A ${STAMP}`,
        rulesForCreation: 'approved_organizers',
        lat: 49.5661,
        lng: 15.9403,
        eventRadiusKm: 15,
      },
      overrideAccess: true,
    })
    muniB = await payload.create({
      collection: 'municipalities',
      data: {
        name: `Test CoOrg Muni B ${STAMP}`,
        rulesForCreation: 'approved_organizers',
        lat: 49.5661,
        lng: 15.9403,
        eventRadiusKm: 15,
      },
      overrideAccess: true,
    })
    cat = await payload.create({
      collection: 'event-categories',
      data: { name: `Test Category CoOrg ${STAMP}` },
      overrideAccess: true,
    })

    const makeUser = async (name: string, municipality: number) => {
      const user = await payload.create({
        collection: 'users',
        data: { email: `${name}-${STAMP}@test.local`, password: 'test1234', role: 'user' },
        overrideAccess: true,
      })
      await payload.create({
        collection: 'profiles',
        data: { user: user.id, fullName: `${name} ${STAMP}`, municipality },
        overrideAccess: true,
      })
      await acceptOrganizerTerms(payload, user.id)
      return user
    }
    adminA = await makeUser('coorg-admin-a', muniA.id)
    pubOrganizerA = await makeUser('coorg-hospoda-a', muniA.id)
    residentA = await makeUser('coorg-resident-a', muniA.id)
    // Lives in A, but organizes only in B.
    organizerB = await makeUser('coorg-organizer-b', muniA.id)

    for (const [user, municipality, role] of [
      [adminA, muniA, 'municipality_admin'],
      [pubOrganizerA, muniA, 'organizer'],
      [organizerB, muniB, 'organizer'],
    ] as const) {
      await payload.create({
        collection: 'user-roles',
        data: { user: user.id, municipality: municipality.id, role },
        overrideAccess: true,
      })
    }
  })

  afterAll(async () => {
    const userIds = [adminA.id, pubOrganizerA.id, residentA.id, organizerB.id]
    await payload
      .delete({ collection: 'co-organizing-requests', where: { event: { in: eventIds } }, overrideAccess: true })
      .catch(() => {})
    await payload.delete({ collection: 'events', where: { id: { in: eventIds } }, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'organizations', where: { owner: { in: userIds } }, overrideAccess: true }).catch(() => {})
    await payload
      .delete({ collection: 'organizer-requests', where: { user: { in: userIds } }, overrideAccess: true })
      .catch(() => {})
    await payload.delete({ collection: 'notifications', where: { user: { in: userIds } }, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'event-categories', id: cat.id, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'profiles', where: { user: { in: userIds } }, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'user-roles', where: { user: { in: userIds } }, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'users', where: { id: { in: userIds } }, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'municipalities', id: muniA.id, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'municipalities', id: muniB.id, overrideAccess: true }).catch(() => {})
  })

  it('granting the organizer role brings an organization along, named after the person', async () => {
    const pubOrg = await organizationOf(pubOrganizerA, muniA)
    expect(pubOrg?.name).toBe(`coorg-hospoda-a ${STAMP}`)
    expect(pubOrg?.type).toBe('individual')
    expect(await organizationOf(adminA, muniA)).toBeUndefined()
  })

  it("the obec admin can run an event with one of the obec's organizations, once it accepts", async () => {
    const pubOrg = await organizationOf(pubOrganizerA, muniA)
    // Nobody is put on an event without their consent — not even by the obec.
    await expect(
      payload.create({ collection: 'events', data: eventData([pubOrg.id]), user: adminA, overrideAccess: false }),
    ).rejects.toThrow(/pozvánku/)
    const created = await payload.create({
      collection: 'events',
      data: eventData([]),
      user: adminA,
      overrideAccess: false,
    })
    eventIds.push(created.id)
    const invitation = await payload.create({
      collection: 'co-organizing-requests',
      data: { event: created.id, organization: pubOrg.id } as never,
      user: adminA,
      overrideAccess: false,
    })
    expect(invitation.status).toBe('pending')
    await payload.update({
      collection: 'co-organizing-requests',
      id: invitation.id,
      data: { status: 'approved' },
      user: pubOrganizerA,
      overrideAccess: false,
    })

    const event = await payload.findByID({ collection: 'events', id: created.id, depth: 0, overrideAccess: true })
    expect(event.coOrganizations).toHaveLength(1)
    // Derived from the organization — access rules keep working off the owner.
    expect((event.coOrganizers ?? []).map((u) => (typeof u === 'object' ? u.id : u))).toEqual([pubOrganizerA.id])
    // Founded by the obec's admin, so it's run as the obec.
    const organization = await payload.findByID({
      collection: 'organizations',
      id: typeof event.organization === 'object' ? event.organization!.id : event.organization!,
      depth: 0,
      overrideAccess: true,
    })
    expect(organization.type).toBe('municipality')
    expect(typeof organization.municipality === 'object' ? organization.municipality.id : organization.municipality).toBe(
      muniA.id,
    )
  })

  it("an organizer's event is run as their organization, which can't co-organize it too", async () => {
    const pubOrg = await organizationOf(pubOrganizerA, muniA)
    const event = await payload.create({
      collection: 'events',
      data: eventData([], pubOrganizerA),
      user: pubOrganizerA,
      overrideAccess: false,
    })
    eventIds.push(event.id)
    expect(typeof event.organization === 'object' ? event.organization?.id : event.organization).toBe(pubOrg.id)

    await expect(
      payload.create({
        collection: 'events',
        data: eventData([pubOrg.id], pubOrganizerA),
        user: pubOrganizerA,
        overrideAccess: false,
      }),
    ).rejects.toThrow()
  })

  it('a made-up organization cannot be a co-organizer', async () => {
    await expect(
      payload.create({ collection: 'events', data: eventData([2_000_000_000]), user: adminA, overrideAccess: false }),
    ).rejects.toThrow()
  })

  it("another obec's organization cannot be a co-organizer, even if its owner lives here", async () => {
    const otherOrg = await organizationOf(organizerB, muniB)
    expect(otherOrg).toBeTruthy()
    await expect(
      payload.create({ collection: 'events', data: eventData([otherOrg.id]), user: adminA, overrideAccess: false }),
    ).rejects.toThrow()
  })

  it('approving an organizer request creates the organization the applicant asked for', async () => {
    const request = await payload.create({
      collection: 'organizer-requests',
      data: {
        user: residentA.id,
        municipality: muniA.id,
        reason: 'Chodím se seniory na procházky a chci je zvát přes aplikaci.',
        organizationName: '  Vycházky pro seniory ',
        organizationType: 'individual',
        status: 'pending',
      },
      user: residentA,
      overrideAccess: false,
    })
    await payload.update({
      collection: 'organizer-requests',
      id: request.id,
      data: { status: 'approved' },
      user: adminA,
      overrideAccess: false,
    })

    const org = await organizationOf(residentA, muniA)
    expect(org?.name).toBe('Vycházky pro seniory')
    expect(org?.type).toBe('individual')
  })

  it('an organizer request has to say who the applicant organizes as', async () => {
    await expect(
      payload.create({
        collection: 'organizer-requests',
        data: {
          user: organizerB.id,
          municipality: muniA.id,
          reason: 'Chci pořádat akce i tady ve vaší obci.',
          status: 'pending',
        },
        user: organizerB,
        overrideAccess: false,
      }),
    ).rejects.toThrow()
  })
})

describe("Obec admin's events are off-limits to organizers (Events canUpdateEvent)", () => {
  let muni: { id: number }
  let cat: { id: number }
  let admin: { id: number; email: string; role: string }
  let pub: { id: number; email: string; role: string }
  let club: { id: number; email: string; role: string }
  let resident: { id: number; email: string; role: string }
  let adminEvent: { id: number }
  let pubEvent: { id: number }
  let registration: { id: number }

  const eventData = (organizer: number, coOrganizations: number[]) => ({
    title: `Ownership Event ${STAMP}`,
    dateTime: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    locationText: 'Test location',
    lat: 49.5661,
    lng: 15.9403,
    capacity: 10,
    organizer,
    coOrganizations,
    categories: [cat.id],
    municipality: muni.id,
    status: 'active' as const,
    isPaid: false,
    registrationApprovalMode: 'manual' as const,
  })

  beforeAll(async () => {
    const payloadConfig = await config
    payload = await getPayload({ config: payloadConfig })

    muni = await payload.create({
      collection: 'municipalities',
      data: {
        name: `Test Ownership Muni ${STAMP}`,
        rulesForCreation: 'approved_organizers',
        lat: 49.5661,
        lng: 15.9403,
        eventRadiusKm: 15,
      },
      overrideAccess: true,
    })
    cat = await payload.create({
      collection: 'event-categories',
      data: { name: `Test Category Ownership ${STAMP}` },
      overrideAccess: true,
    })

    const makeUser = async (name: string) => {
      const user = await payload.create({
        collection: 'users',
        data: { email: `${name}-${STAMP}@test.local`, password: 'test1234', role: 'user' },
        overrideAccess: true,
      })
      await payload.create({
        collection: 'profiles',
        data: { user: user.id, fullName: `${name} ${STAMP}`, municipality: muni.id, notifyEmail: false },
        overrideAccess: true,
      })
      await acceptOrganizerTerms(payload, user.id)
      return user
    }
    admin = await makeUser('own-admin')
    pub = await makeUser('own-hospoda')
    club = await makeUser('own-spolek')
    resident = await makeUser('own-resident')

    for (const [user, role] of [
      [admin, 'municipality_admin'],
      [pub, 'organizer'],
      [club, 'organizer'],
    ] as const) {
      await payload.create({
        collection: 'user-roles',
        data: { user: user.id, municipality: muni.id, role },
        overrideAccess: true,
      })
    }

    const orgs = await payload.find({
      collection: 'organizations',
      where: { municipality: { equals: muni.id } },
      depth: 0,
      overrideAccess: true,
    })
    const orgOf = (user: { id: number }) =>
      orgs.docs.find((o) => (typeof o.owner === 'object' ? o.owner?.id : o.owner) === user.id)!.id

    // Trusted writes: co-organizers otherwise join only by accepting an invitation.
    adminEvent = await payload.create({
      collection: 'events',
      data: eventData(admin.id, [orgOf(pub)]),
      overrideAccess: true,
    })
    pubEvent = await payload.create({
      collection: 'events',
      data: eventData(pub.id, [orgOf(club)]),
      overrideAccess: true,
    })
    registration = await payload.create({
      collection: 'registrations',
      data: { event: adminEvent.id, user: resident.id, status: 'pending' },
      overrideAccess: true,
    })
  })

  afterAll(async () => {
    const userIds = [admin.id, pub.id, club.id, resident.id]
    const eventIds = [adminEvent?.id, pubEvent?.id].filter(Boolean)
    await payload
      .delete({ collection: 'registrations', where: { event: { in: eventIds } }, overrideAccess: true })
      .catch(() => {})
    await payload.delete({ collection: 'events', where: { id: { in: eventIds } }, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'organizations', where: { owner: { in: userIds } }, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'event-categories', id: cat.id, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'notifications', where: { user: { in: userIds } }, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'profiles', where: { user: { in: userIds } }, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'user-roles', where: { user: { in: userIds } }, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'users', where: { id: { in: userIds } }, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'municipalities', id: muni.id, overrideAccess: true }).catch(() => {})
  })

  it("an organizer co-organizing the admin's event edits it like everyone organizing it", async () => {
    const edited = await payload.update({
      collection: 'events',
      id: adminEvent.id,
      data: { title: 'Upraveno hospodou' },
      user: pub,
      overrideAccess: false,
    })
    expect(edited.title).toBe('Upraveno hospodou')
  })

  it("an organizer co-organizing the admin's event can't cancel it without the obec's consent", async () => {
    await expect(
      payload.update({
        collection: 'events',
        id: adminEvent.id,
        data: { deletedAt: new Date().toISOString(), status: 'cancelled' },
        user: pub,
        overrideAccess: false,
      }),
    ).rejects.toThrow(/souhlasem/)

    const fresh = await payload.findByID({ collection: 'events', id: adminEvent.id, overrideAccess: true })
    expect(fresh.deletedAt).toBeFalsy()
  })

  it('a bulk update by that organizer reaches every event they organize', async () => {
    const result = await payload.update({
      collection: 'events',
      where: { id: { in: [adminEvent.id, pubEvent.id] } },
      data: { description: 'Hromadná úprava' },
      user: pub,
      overrideAccess: false,
    })
    expect(result.docs.map((d) => d.id).sort()).toEqual([adminEvent.id, pubEvent.id].sort())
  })

  it("that organizer co-organizes the admin's event but doesn't decide its registrations — the obec, its creator, does", async () => {
    await expect(
      payload.update({
        collection: 'registrations',
        id: registration.id,
        data: { status: 'approved' },
        user: pub,
        overrideAccess: false,
      }),
    ).rejects.toThrow(/jen pořadatel, který akci založil/)

    const updated = await payload.update({
      collection: 'registrations',
      id: registration.id,
      data: { status: 'approved' },
      user: admin,
      overrideAccess: false,
    })
    expect(updated.status).toBe('approved')
  })

  it("the obec admin can edit and cancel an organizer's event (a problem, a fraud)", async () => {
    const edited = await payload.update({
      collection: 'events',
      id: pubEvent.id,
      data: { title: 'Upraveno adminem obce' },
      user: admin,
      overrideAccess: false,
    })
    expect(edited.title).toBe('Upraveno adminem obce')

    const cancelled = await payload.update({
      collection: 'events',
      id: pubEvent.id,
      data: { deletedAt: new Date().toISOString(), status: 'cancelled' },
      user: admin,
      overrideAccess: false,
    })
    expect(cancelled.deletedAt).toBeTruthy()

    // Cancelled is final — not even the obec brings it back.
    await expect(
      payload.update({
        collection: 'events',
        id: pubEvent.id,
        data: { deletedAt: null, status: 'active' },
        user: admin,
        overrideAccess: true,
      }),
    ).rejects.toThrow(/obnovit/)

    await payload.update({
      collection: 'events',
      id: pubEvent.id,
      data: { deletedAt: null, status: 'active' },
      overrideAccess: true,
    })
  })

  it("an organizer co-organizing another organizer's event can still edit it", async () => {
    const edited = await payload.update({
      collection: 'events',
      id: pubEvent.id,
      data: { title: 'Upraveno spolkem' },
      user: club,
      overrideAccess: false,
    })
    expect(edited.title).toBe('Upraveno spolkem')
  })

  it("an organizer not on the admin's event cannot touch it at all", async () => {
    await expect(
      payload.update({
        collection: 'events',
        id: adminEvent.id,
        data: { title: 'Cizí zásah' },
        user: club,
        overrideAccess: false,
      }),
    ).rejects.toThrow()
  })

  it('creatorForViewer tells the frontend who keeps attendance and the volunteers', async () => {
    const read = (id: number, user: typeof admin) => payload.findByID({ collection: 'events', id, user, overrideAccess: false })

    // The obec runs adminEvent — its admins are the creator, its spolupořadatel isn't.
    expect((await read(adminEvent.id, admin)).creatorForViewer).toBe(true)
    expect((await read(adminEvent.id, pub)).creatorForViewer).toBe(false)
    expect((await read(pubEvent.id, pub)).creatorForViewer).toBe(true)
    expect((await read(pubEvent.id, club)).creatorForViewer).toBe(false)
    // Overseeing someone else's event doesn't make the obec its creator.
    expect((await read(pubEvent.id, admin)).creatorForViewer).toBe(false)
  })
})

describe('Organizer requests carry a reason (OrganizerRequests.reason)', () => {
  let muni: { id: number }
  let admin: { id: number; email: string; role: string }
  let applicant: { id: number; email: string; role: string }

  beforeAll(async () => {
    const payloadConfig = await config
    payload = await getPayload({ config: payloadConfig })

    muni = await payload.create({
      collection: 'municipalities',
      data: {
        name: `Test Reason Muni ${STAMP}`,
        rulesForCreation: 'approved_organizers',
        lat: 49.5661,
        lng: 15.9403,
        eventRadiusKm: 15,
      },
      overrideAccess: true,
    })
    const makeUser = async (name: string) => {
      const user = await payload.create({
        collection: 'users',
        data: { email: `${name}-${STAMP}@test.local`, password: 'test1234', role: 'user' },
        overrideAccess: true,
      })
      await payload.create({
        collection: 'profiles',
        data: { user: user.id, fullName: `${name} ${STAMP}`, municipality: muni.id, notifyEmail: false },
        overrideAccess: true,
      })
      await acceptOrganizerTerms(payload, user.id)
      return user
    }
    admin = await makeUser('reason-admin')
    applicant = await makeUser('reason-applicant')
    await payload.create({
      collection: 'user-roles',
      data: { user: admin.id, municipality: muni.id, role: 'municipality_admin' },
      overrideAccess: true,
    })
  })

  afterAll(async () => {
    const userIds = [admin.id, applicant.id]
    await payload
      .delete({ collection: 'organizer-requests', where: { user: { in: userIds } }, overrideAccess: true })
      .catch(() => {})
    await payload.delete({ collection: 'notifications', where: { user: { in: userIds } }, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'profiles', where: { user: { in: userIds } }, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'user-roles', where: { user: { in: userIds } }, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'users', where: { id: { in: userIds } }, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'municipalities', id: muni.id, overrideAccess: true }).catch(() => {})
  })

  it('a request without a reason (or a too-short one) is rejected', async () => {
    for (const reason of [undefined, '   ', 'chci']) {
      await expect(
        payload.create({
          collection: 'organizer-requests',
          data: {
            user: applicant.id,
            municipality: muni.id,
            reason,
            organizationName: 'Kavárna',
            organizationType: 'business',
            status: 'pending',
          },
          user: applicant,
          overrideAccess: false,
        }),
      ).rejects.toThrow()
    }
  })

  it('the reason is stored, shown to the obec admin, and in their notification', async () => {
    const reason = 'Na náměstí provozuji kavárnu a chci tu pořádat komunitní večery.'
    const created = await payload.create({
      collection: 'organizer-requests',
      data: {
        user: applicant.id,
        municipality: muni.id,
        reason: `  ${reason}  `,
        organizationName: 'Kavárna Na Náměstí',
        organizationType: 'business',
        status: 'pending',
      },
      user: applicant,
      overrideAccess: false,
    })
    expect(created.reason).toBe(reason)
    expect(created.organizationName).toBe('Kavárna Na Náměstí')

    const seenByAdmin = await payload.findByID({
      collection: 'organizer-requests',
      id: created.id,
      user: admin,
      overrideAccess: false,
    })
    expect(seenByAdmin.reason).toBe(reason)

    // The admin notification is fire-and-forget — give it a moment to land.
    let message: string | undefined
    for (let i = 0; i < 20 && !message; i++) {
      const found = await payload.find({
        collection: 'notifications',
        where: { user: { equals: admin.id } },
        limit: 1,
        overrideAccess: true,
      })
      message = found.docs[0]?.message
      if (!message) await new Promise((r) => setTimeout(r, 100))
    }
    expect(message).toContain(reason)
    expect(message).toContain('Kavárna Na Náměstí')
  })

  it('nobody can rewrite the reason afterwards', async () => {
    const request = (
      await payload.find({
        collection: 'organizer-requests',
        where: { user: { equals: applicant.id } },
        limit: 1,
        overrideAccess: true,
      })
    ).docs[0]
    const updated = await payload.update({
      collection: 'organizer-requests',
      id: request.id,
      data: { reason: 'Přepsané zdůvodnění, které tu nemá co dělat.' },
      user: admin,
      overrideAccess: false,
    })
    expect(updated.reason).toBe(request.reason)
  })
})
