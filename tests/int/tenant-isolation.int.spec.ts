// @vitest-environment node
import { createLocalReq, getPayload, type Payload, type PayloadRequest, type Where } from 'payload'
import config from '@/payload.config'

import { describe, it, beforeAll, afterAll, expect, vi } from 'vitest'

vi.mock('@/lib/queue/queues', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/queue/queues')>()),
  enqueueEmail: vi.fn(async () => undefined),
  enqueueSms: vi.fn(async () => undefined),
  enqueueEventUpdated: vi.fn(async () => undefined),
  enqueueEventCancelled: vi.fn(async () => undefined),
  enqueueImportEvents: vi.fn(async () => undefined),
}))

/**
 * Every collection says how its rows belong to an obec (or a person), and the test proves it of
 * each one: what Payload's own access functions allow a signed-in user of obec B on the rows of
 * obec A — read, update, delete — evaluated exactly as REST does (the returned Where narrowed to the
 * row). A new collection fails the first test until it's classified here, and a classified one
 * fails until obec A has a row of it to attack.
 *
 * Exceptions are named, each with its reason — anything visible across obce is a decision, never a
 * default.
 */
type Op = 'read' | 'update' | 'delete'
type Rule =
  /** Only a platform admin (Users.role 'admin') reads or touches a row. */
  | { kind: 'platform' }
  /** Read by everyone; written only by the platform — or, with `ownedVia`, by the obec the row is. */
  | { kind: 'shared'; ownedVia?: string }
  /** Rows of one obec, found through `path`. `crossObecRead`: read across obce on purpose — why. */
  | { kind: 'obec'; path: string; crossObecRead?: string; publicRead?: string; adminManages?: Op[] }
  /** Rows of one person, found through `path`. */
  | { kind: 'person'; path: string }

const RULES: Record<string, Rule> = {
  // Platform only — ledgers, logs and the platform's own records.
  'active-user-snapshots': { kind: 'platform' },
  'audit-log': { kind: 'platform' },
  'auth-identities': { kind: 'platform' },
  'email-usage': { kind: 'platform' },
  'legal-requirements': { kind: 'platform' },
  outbox: { kind: 'platform' },
  'package-orders': { kind: 'platform' },
  'security-events': { kind: 'platform' },
  'sms-messages': { kind: 'platform' },
  'system-logs': { kind: 'platform' },
  'usage-events': { kind: 'platform' },
  // One list for everybody.
  'event-categories': { kind: 'shared' },
  microregions: { kind: 'shared' },
  media: { kind: 'shared' },
  municipalities: { kind: 'shared', ownedVia: 'id' },
  organizations: { kind: 'shared', ownedVia: 'municipality' },
  // Rows of an obec.
  events: {
    kind: 'obec',
    path: 'municipality',
    publicRead: 'the public listing of events — anybody may see what goes on in any obec',
    adminManages: ['read', 'update'],
  },
  registrations: { kind: 'obec', path: 'event.municipality', adminManages: ['read', 'delete'] },
  'user-roles': { kind: 'obec', path: 'municipality', adminManages: ['read', 'delete'] },
  'organizer-requests': { kind: 'obec', path: 'municipality', adminManages: ['read', 'update', 'delete'] },
  'pool-invitations': { kind: 'obec', path: 'municipality', adminManages: ['read'] },
  'resident-messages': { kind: 'obec', path: 'municipality', adminManages: ['read'] },
  'review-complaints': { kind: 'obec', path: 'municipality', adminManages: ['read'] },
  'event-sources': { kind: 'obec', path: 'municipality', adminManages: ['read', 'update', 'delete'] },
  'import-runs': { kind: 'obec', path: 'municipality', adminManages: ['read'] },
  'event-import-candidates': { kind: 'obec', path: 'municipality', adminManages: ['read'] },
  'co-organizing-requests': { kind: 'obec', path: 'municipality' },
  'event-deletion-requests': { kind: 'obec', path: 'municipality' },
  'event-feedback': { kind: 'obec', path: 'registration.event.municipality', adminManages: ['read'] },
  'volunteer-invitations': { kind: 'obec', path: 'event.municipality', adminManages: ['read'] },
  'volunteer-ratings': {
    kind: 'obec',
    path: 'event.municipality',
    crossObecRead: 'the volunteer pool — whoever organizes anywhere weighs whom to invite by it (VolunteerRatings canReadRating)',
  },
  // Rows of a person.
  users: { kind: 'person', path: 'id' },
  profiles: { kind: 'person', path: 'user' },
  consents: { kind: 'person', path: 'user' },
  exports: { kind: 'person', path: 'owner' },
  notifications: { kind: 'person', path: 'user' },
  favorites: { kind: 'person', path: 'user' },
}

let payload: Payload
const STAMP = Date.now()
const DAY = 24 * 60 * 60 * 1000
const OPS: Op[] = ['read', 'update', 'delete']

type TestUser = { id: number; email: string; role: string }
type World = { obec: { id: number }; admin: TestUser; organizer: TestUser; resident: TestUser; eventId: number }

describe('Tenant isolation — every collection, every operation', () => {
  const userIds: number[] = []
  const obecIds: number[] = []
  let categoryId: number
  let victim: World
  let attacker: World
  let outsider: TestUser
  const reqs = new Map<number, PayloadRequest>()

  const makeUser = async (name: string) => {
    const u = (await payload.create({
      collection: 'users',
      data: { email: `tenancy-${name}-${STAMP}@test.local`, password: 'test1234', role: 'user' },
      overrideAccess: true,
    })) as TestUser
    userIds.push(u.id)
    await payload.create({
      collection: 'profiles',
      data: { user: u.id, fullName: `Tenancy ${name}` } as never,
      overrideAccess: true,
    })
    return u
  }

  const makeWorld = async (label: string): Promise<World> => {
    const obec = await payload.create({
      collection: 'municipalities',
      data: {
        name: `Tenancy ${label} ${STAMP}`,
        lat: 49.4,
        lng: 15.2,
        eventRadiusKm: 15,
        rulesForCreation: 'approved_organizers',
      },
      overrideAccess: true,
    })
    obecIds.push(obec.id)
    const admin = await makeUser(`${label}-admin`)
    const organizer = await makeUser(`${label}-organizer`)
    const resident = await makeUser(`${label}-resident`)
    await payload.create({
      collection: 'user-roles',
      data: { user: admin.id, municipality: obec.id, role: 'municipality_admin' },
      overrideAccess: true,
    })
    await payload.create({
      collection: 'user-roles',
      data: { user: organizer.id, municipality: obec.id, role: 'organizer' },
      overrideAccess: true,
    })
    const event = await payload.create({
      collection: 'events',
      data: {
        title: `Tenancy event ${label} ${STAMP}`,
        dateTime: new Date(Date.now() + 5 * DAY).toISOString(),
        locationText: 'Náves',
        lat: 49.4,
        lng: 15.2,
        capacity: 10,
        organizer: admin.id,
        municipality: obec.id,
        categories: [categoryId],
        status: 'active',
        isPaid: false,
        registrationApprovalMode: 'manual',
      },
      context: { skipNotifications: true },
      overrideAccess: true,
    })
    const orgId = (
      await payload.find({
        collection: 'organizations',
        where: { municipality: { equals: obec.id } },
        depth: 0,
        limit: 1,
        overrideAccess: true,
      })
    ).docs[0]!.id

    // Straight into the tables: the rows only have to exist — their own hooks are other tests' business.
    const db = (collection: string, data: Record<string, unknown>) =>
      payload.db.create({ collection: collection as 'events', data }) as Promise<{ id: number }>
    const title = `Tenancy event ${label}`
    const registration = await db('registrations', {
      event: event.id,
      user: resident.id,
      status: 'approved',
      role: 'participant',
      attendanceStatus: 'not_marked',
    })
    const feedback = await db('event-feedback', { registration: registration.id, satisfactionRating: 5 })
    await db('volunteer-ratings', {
      registration: registration.id,
      event: event.id,
      eventTitle: title,
      volunteer: resident.id,
      ratedBy: admin.id,
      rating: 5,
    })
    await db('volunteer-invitations', {
      event: event.id,
      eventTitle: title,
      volunteer: resident.id,
      invitedBy: admin.id,
      status: 'pending',
      kind: 'invitation',
    })
    await db('review-complaints', {
      reviewType: 'event-feedback',
      eventFeedback: feedback.id,
      event: event.id,
      municipality: obec.id,
      complainant: admin.id,
      reason: 'test',
      status: 'pending',
    })
    await db('organizer-requests', { user: resident.id, municipality: obec.id, status: 'pending', kind: 'role' })
    await db('pool-invitations', { user: resident.id, municipality: obec.id, status: 'pending' })
    await db('resident-messages', { municipality: obec.id, title: 'Uzavírka', message: 'Most je zavřený.' })
    await db('event-sources', { municipality: obec.id, url: `https://example.org/tenancy-${label}-${STAMP}` })
    await db('import-runs', { municipality: obec.id, trigger: 'manual', startedAt: new Date().toISOString(), status: 'success' })
    await db('event-import-candidates', {
      municipality: obec.id,
      origin: 'text',
      externalKey: `tenancy-${label}-${STAMP}`,
      title,
      startsAt: new Date(Date.now() + 10 * DAY).toISOString(),
      status: 'pending',
    })
    await db('co-organizing-requests', {
      event: event.id,
      eventTitle: title,
      municipality: obec.id,
      organization: orgId,
      organizationName: 'Tenancy org',
      requestedBy: admin.id,
      expiresAt: new Date(Date.now() + 5 * DAY).toISOString(),
      status: 'pending',
    })
    await db('event-deletion-requests', {
      event: event.id,
      municipality: obec.id,
      eventTitle: title,
      requestedBy: admin.id,
      expiresAt: new Date(Date.now() + 5 * DAY).toISOString(),
      status: 'pending',
    })
    // The resident's own rows.
    await db('consents', { user: resident.id, type: 'platform_terms', version: '1', grantedAt: new Date().toISOString() })
    await db('exports', {
      owner: resident.id,
      kind: 'community-report',
      format: 'csv',
      params: {},
      status: 'done',
      expiresAt: new Date(Date.now() + DAY).toISOString(),
    })
    await db('notifications', { user: resident.id, title: 'Tenancy', message: 'Tenancy' })
    await db('favorites', { user: resident.id, event: event.id })
    return { obec, admin, organizer, resident, eventId: event.id }
  }

  const reqOf = async (u: TestUser) => {
    if (!reqs.has(u.id)) reqs.set(u.id, await createLocalReq({ user: { ...u, collection: 'users' } as never }, payload))
    return reqs.get(u.id)!
  }

  /** Of `ids`, the rows `user` may `op` — Payload's access function for the collection, its Where
   * applied to each row, as a REST call would. Payload's default for a missing function is "any
   * signed-in user", so a missing one allows everything. */
  const allowed = async (slug: string, op: Op, user: TestUser, ids: number[]): Promise<number[]> => {
    if (ids.length === 0) return []
    const fn = payload.collections[slug as 'events'].config.access[op]
    const req = await reqOf(user)
    const verdicts = await Promise.all(
      ids.map(async (id) => {
        const result = fn ? await fn({ req, id } as never) : true
        if (result === true) return id
        if (!result) return null
        const { totalDocs } = await payload.count({
          collection: slug as 'events',
          where: { and: [result as Where, { id: { equals: id } }] },
          overrideAccess: true,
        })
        return totalDocs > 0 ? id : null
      }),
    )
    return verdicts.filter((id): id is number => id !== null)
  }

  const idsWhere = async (slug: string, where: Where) =>
    (
      await payload.find({ collection: slug as 'events', where, depth: 0, pagination: false, overrideAccess: true, select: {} })
    ).docs.map((doc) => Number(doc.id))

  const rowsOf = (slug: string, rule: Rule, world: World) => {
    if (rule.kind === 'obec') return idsWhere(slug, { [rule.path]: { equals: world.obec.id } })
    if (rule.kind === 'person') return idsWhere(slug, { [rule.path]: { equals: world.resident.id } })
    if (rule.kind === 'shared' && rule.ownedVia) return idsWhere(slug, { [rule.ownedVia]: { equals: world.obec.id } })
    return Promise.resolve([] as number[])
  }

  beforeAll(async () => {
    payload = await getPayload({ config: await config })
    categoryId = (
      await payload.create({ collection: 'event-categories', data: { name: `Tenancy category ${STAMP}` }, overrideAccess: true })
    ).id
    victim = await makeWorld('victim')
    attacker = await makeWorld('attacker')
    outsider = await makeUser('outsider')
  }, 240_000)

  afterAll(async () => {
    const quietly = (p: Promise<unknown>) => p.catch(() => {})
    const eventIds = [victim?.eventId, attacker?.eventId].filter(Boolean)
    for (const [collection, where] of [
      ['review-complaints', { event: { in: eventIds } }],
      ['volunteer-ratings', { event: { in: eventIds } }],
      ['event-feedback', { 'registration.event': { in: eventIds } }],
      ['volunteer-invitations', { event: { in: eventIds } }],
      ['co-organizing-requests', { event: { in: eventIds } }],
      ['event-deletion-requests', { event: { in: eventIds } }],
      ['event-import-candidates', { municipality: { in: obecIds } }],
      ['import-runs', { municipality: { in: obecIds } }],
      ['event-sources', { municipality: { in: obecIds } }],
      ['pool-invitations', { municipality: { in: obecIds } }],
      ['resident-messages', { municipality: { in: obecIds } }],
      ['organizer-requests', { municipality: { in: obecIds } }],
      ['registrations', { event: { in: eventIds } }],
      ['consents', { user: { in: userIds } }],
      ['exports', { owner: { in: userIds } }],
      ['notifications', { user: { in: userIds } }],
      ['favorites', { user: { in: userIds } }],
    ] as const) {
      await quietly(payload.db.deleteMany({ collection: collection as 'events', where: where as Where }))
    }
    for (const id of obecIds) {
      await quietly(payload.delete({ collection: 'events', where: { municipality: { equals: id } }, overrideAccess: true }))
      await quietly(payload.delete({ collection: 'municipalities', id, overrideAccess: true }))
    }
    await quietly(payload.delete({ collection: 'profiles', where: { user: { in: userIds } }, overrideAccess: true }))
    await quietly(payload.delete({ collection: 'event-categories', id: categoryId, overrideAccess: true }))
    for (const id of userIds) await quietly(payload.delete({ collection: 'users', id, overrideAccess: true }))
  })

  it('every collection says how its rows belong to an obec or a person', () => {
    const slugs: string[] = payload.config.collections.map((c) => c.slug).filter((slug) => !slug.startsWith('payload-'))
    const unclassified = slugs.filter((slug) => !(slug in RULES))
    expect(unclassified, 'classify the new collection in RULES (tests/int/tenant-isolation.int.spec.ts)').toEqual([])
    expect(
      Object.keys(RULES).filter((slug) => !slugs.includes(slug)),
      'RULES names a collection that no longer exists',
    ).toEqual([])
  })

  it("obec A has a row of every obec's and person's collection — nothing is checked against an empty table", async () => {
    const empty: string[] = []
    for (const [slug, rule] of Object.entries(RULES)) {
      if (rule.kind === 'platform' || (rule.kind === 'shared' && !rule.ownedVia)) continue
      if ((await rowsOf(slug, rule, victim)).length === 0) empty.push(slug)
    }
    expect(empty, 'add a row of it to makeWorld').toEqual([])
  })

  it('platform collections: nobody but a platform admin reads, changes or deletes a row', async () => {
    const leaks: string[] = []
    for (const [slug, rule] of Object.entries(RULES)) {
      if (rule.kind !== 'platform') continue
      const fns = payload.collections[slug as 'events'].config.access
      for (const user of [attacker.admin, attacker.organizer, outsider]) {
        const req = await reqOf(user)
        for (const op of [...OPS, 'create'] as const) {
          const fn = fns[op]
          const result = fn ? await fn({ req, data: { municipality: victim.obec.id } } as never) : true
          if (result !== false) leaks.push(`${slug}.${op} → ${JSON.stringify(result)} for ${user.email}`)
        }
      }
    }
    expect(leaks).toEqual([])
  })

  it('shared collections: read by everyone, changed and deleted only by the platform or the obec they are', async () => {
    const leaks: string[] = []
    for (const [slug, rule] of Object.entries(RULES)) {
      if (rule.kind !== 'shared') continue
      const victimRows = rule.ownedVia ? await rowsOf(slug, rule, victim) : await idsWhere(slug, {})
      const probe = victimRows.slice(0, 50)
      for (const user of [attacker.admin, attacker.organizer, outsider]) {
        for (const op of ['update', 'delete'] as const) {
          const hit = await allowed(slug, op, user, probe)
          if (hit.length > 0) leaks.push(`${slug}.${op} ${hit.join(',')} for ${user.email}`)
        }
      }
    }
    expect(leaks).toEqual([])
  })

  it('obec collections: a user of obec B never reads, changes or deletes a row of obec A — except where a reason is given', async () => {
    const leaks: string[] = []
    for (const [slug, rule] of Object.entries(RULES)) {
      if (rule.kind !== 'obec') continue
      const victimRows = await rowsOf(slug, rule, victim)
      for (const user of [attacker.admin, attacker.organizer, outsider]) {
        for (const op of OPS) {
          if (op === 'read' && rule.publicRead) continue
          if (op === 'read' && rule.crossObecRead && user !== outsider) continue
          const hit = await allowed(slug, op, user, victimRows)
          if (hit.length > 0) leaks.push(`${slug}.${op} ${hit.join(',')} for ${user.email}`)
        }
      }
    }
    expect(leaks).toEqual([])
  })

  it("obec collections: obec B's admin does reach B's own rows — the rules above don't pass by refusing everybody", async () => {
    const missing: string[] = []
    for (const [slug, rule] of Object.entries(RULES)) {
      if (rule.kind !== 'obec' || !rule.adminManages) continue
      const own = await rowsOf(slug, rule, attacker)
      for (const op of rule.adminManages) {
        if ((await allowed(slug, op, attacker.admin, own)).length === 0) missing.push(`${slug}.${op}`)
      }
    }
    expect(missing).toEqual([])
  })

  it("person collections: nobody else — not the obec's admin, organizer or another resident — reads, changes or deletes a person's row", async () => {
    const leaks: string[] = []
    for (const [slug, rule] of Object.entries(RULES)) {
      if (rule.kind !== 'person') continue
      const victimRows = await rowsOf(slug, rule, victim)
      for (const user of [attacker.admin, attacker.organizer, attacker.resident, outsider]) {
        for (const op of OPS) {
          const hit = await allowed(slug, op, user, victimRows)
          if (hit.length > 0) leaks.push(`${slug}.${op} ${hit.join(',')} for ${user.email}`)
        }
      }
      // …while the person reaches their own.
      if ((await allowed(slug, 'read', victim.resident, victimRows)).length === 0) leaks.push(`${slug}.read refused to its owner`)
    }
    expect(leaks).toEqual([])
  })

  it('nobody of obec B files a row under obec A — a role, an import source, a pool invitation', async () => {
    const attempts: [string, Record<string, unknown>][] = [
      ['user-roles', { user: attacker.admin.id, municipality: victim.obec.id, role: 'municipality_admin' }],
      ['user-roles', { user: attacker.organizer.id, municipality: victim.obec.id, role: 'organizer' }],
      ['event-sources', { municipality: victim.obec.id, url: 'https://example.org/stolen' }],
      ['pool-invitations', { user: victim.resident.id, municipality: victim.obec.id }],
      ['resident-messages', { municipality: victim.obec.id, title: 'x', message: 'x' }],
    ]
    const leaks: string[] = []
    for (const [slug, data] of attempts) {
      for (const user of [attacker.admin, attacker.organizer, outsider]) {
        const fn = payload.collections[slug as 'events'].config.access.create
        const result = fn ? await fn({ req: await reqOf(user), data } as never) : true
        if (result !== false) leaks.push(`${slug}.create ${JSON.stringify(data)} → ${JSON.stringify(result)} for ${user.email}`)
      }
    }
    expect(leaks).toEqual([])
  })
})
