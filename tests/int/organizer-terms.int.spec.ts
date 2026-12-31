// @vitest-environment node
import { getPayload, Payload } from 'payload'
import config from '@/payload.config'

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/queue/queues', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/queue/queues')>()),
  enqueueEmail: vi.fn(async () => undefined),
  enqueueEmailBatches: vi.fn(async () => []),
}))

import { GET, POST } from '@/app/api/account/organizer-terms/route'
import { TERMS_ANNEX, TERMS_PARTS } from '@/content/terms-of-use'
import { PROCESSING_TERMS_VERSION, TERMS_VERSION } from '@/lib/legal'
import { isAdult } from '@/lib/date'
import { legalAttachment } from '@/lib/legal-html'
import { enqueueEmail } from '@/lib/queue/queues'
import { payloadProblem } from '@/lib/queue/payload-schemas'

let payload: Payload
const STAMP = Date.now()
const yearsAgo = (years: number) => {
  const d = new Date()
  d.setFullYear(d.getFullYear() - years)
  d.setDate(d.getDate() - 1)
  return d.toISOString()
}

type TestUser = { id: number; email: string; role: string }

/** Podmínky užívání čl. 4.1, 4.2 a 19.2: an organizer accepts the terms and the processing terms, is 18, and
 * gets what they accepted by e-mail. */
describe('What an organizer accepts', () => {
  let municipality: { id: number }
  let category: { id: number }
  const users: number[] = []

  const makeUser = async (name: string, profile: Record<string, unknown> = {}) => {
    const user = (await payload.create({
      collection: 'users',
      data: {
        email: `terms-${name}-${STAMP}@test.local`,
        password: 'test1234',
        role: 'user',
        emailVerifiedAt: new Date().toISOString(),
      } as never,
      overrideAccess: true,
    })) as TestUser
    users.push(user.id)
    const doc = await payload.create({
      collection: 'profiles',
      data: { user: user.id, fullName: `Osoba ${name}`, municipality: municipality.id, ...profile } as never,
      overrideAccess: true,
    })
    return { user, profileId: doc.id }
  }
  const as = (user: TestUser) => ({ overrideAccess: false as const, user: { ...user, collection: 'users' } as never })
  const headersOf = async (user: TestUser) => {
    const { token } = await payload.login({ collection: 'users', data: { email: user.email, password: 'test1234' } })
    return { Authorization: `JWT ${token}`, 'Content-Type': 'application/json' }
  }
  const accept = async (user: TestUser, body: unknown = { accept: true, adult: true }) =>
    POST(
      new Request('http://localhost/api/account/organizer-terms', {
        method: 'POST',
        headers: await headersOf(user),
        body: JSON.stringify(body),
      }),
    )
  const consentsOf = async (user: TestUser) =>
    (
      await payload.find({
        collection: 'consents',
        where: { user: { equals: user.id } },
        depth: 0,
        pagination: false,
        overrideAccess: true,
      })
    ).docs
  const ask = (user: TestUser) =>
    payload.create({
      collection: 'organizer-requests',
      data: {
        user: user.id,
        municipality: municipality.id,
        reason: 'Chci pořádat pravidelné sousedské večery pro celou obec a její okolí.',
        organizationName: `Spolek ${user.id}`,
        organizationType: 'association',
      } as never,
      ...as(user),
    })
  const found = (user: TestUser) =>
    payload.create({
      collection: 'events',
      data: {
        title: `Terms ${STAMP}`,
        dateTime: new Date(Date.now() + 5 * 86_400_000).toISOString(),
        locationText: 'Náves',
        lat: 49.4,
        lng: 15.2,
        capacity: 10,
        organizer: user.id,
        municipality: municipality.id,
        categories: [category.id],
        registrationApprovalMode: 'auto',
      } as never,
      ...as(user),
    })

  beforeAll(async () => {
    payload = await getPayload({ config: await config })
    municipality = await payload.create({
      collection: 'municipalities',
      data: { name: `Terms ${STAMP}`, rulesForCreation: 'approved_organizers', lat: 49.4, lng: 15.2, eventRadiusKm: 15 } as never,
      overrideAccess: true,
    })
    category = await payload.create({
      collection: 'event-categories',
      data: { name: `Terms ${STAMP}` } as never,
      overrideAccess: true,
    })
  }, 120_000)

  beforeEach(() => vi.mocked(enqueueEmail).mockClear())

  afterAll(async () => {
    await payload
      .delete({ collection: 'events', where: { municipality: { equals: municipality.id } }, overrideAccess: true })
      .catch(() => {})
    await payload.delete({ collection: 'municipalities', id: municipality.id, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'event-categories', id: category.id, overrideAccess: true }).catch(() => {})
    for (const id of users) await payload.delete({ collection: 'users', id, overrideAccess: true }).catch(() => {})
  })

  it('no request for the role without them; with them it goes through, on record and confirmed once by e-mail', async () => {
    const { user } = await makeUser('applicant')
    await expect(ask(user)).rejects.toThrow(/podmínky pro pořadatele/)

    expect((await accept(user, { accept: true })).status).toBe(400)
    expect(await consentsOf(user)).toHaveLength(0)

    expect((await accept(user)).status).toBe(200)
    expect((await accept(user)).status).toBe(200)
    expect((await consentsOf(user)).map((c) => [c.type, c.version]).sort()).toEqual([
      ['age_18_plus', '1.0'],
      ['organizer_terms', TERMS_VERSION],
      ['processing_terms', PROCESSING_TERMS_VERSION],
    ])
    expect(vi.mocked(enqueueEmail)).toHaveBeenCalledTimes(1)
    const [mail] = vi.mocked(enqueueEmail).mock.calls[0]
    expect(mail).toMatchObject({ to: user.email, legalDocuments: ['terms', 'processing_terms'] })

    expect((await ask(user)).status).toBe('pending')
  })

  it('an organizer appointed by the obec founds no event until they accept; the obec’s admin needs nothing', async () => {
    const { user } = await makeUser('appointed')
    const { user: admin } = await makeUser('obec-admin')
    await payload.create({
      collection: 'user-roles',
      data: { user: user.id, municipality: municipality.id, role: 'organizer' },
      overrideAccess: true,
    })
    await payload.create({
      collection: 'user-roles',
      data: { user: admin.id, municipality: municipality.id, role: 'municipality_admin' },
      overrideAccess: true,
    })

    await expect(found(user)).rejects.toThrow(/přijměte prosím podmínky/)
    const state = await GET(new Request('http://localhost/api/account/organizer-terms', { headers: await headersOf(user) }))
    expect(await state.json()).toEqual({ accepted: false })
    await accept(user)
    expect((await found(user)).id).toBeTruthy()
    expect((await found(admin)).id).toBeTruthy()
  })

  it('nobody under 18 organizes or stands for an obec', async () => {
    const { user } = await makeUser('young', { dateOfBirth: yearsAgo(16) })
    const response = await accept(user)
    expect(response.status).toBe(400)
    expect(await consentsOf(user)).toHaveLength(0)
    for (const role of ['organizer', 'municipality_admin'] as const) {
      await expect(
        payload.create({
          collection: 'user-roles',
          data: { user: user.id, municipality: municipality.id, role },
          overrideAccess: true,
        }),
      ).rejects.toThrow(/mladší 18 let/)
    }
    const now = new Date('2026-12-30T12:00:00.000Z')
    expect(isAdult('2008-12-30T00:00:00.000Z', now)).toBe(true)
    expect(isAdult('2008-12-31T00:00:00.000Z', now)).toBe(false)
  })

  it('onboarding isn’t finished without the terms on record — a Google sign-up too; then their text is e-mailed', async () => {
    const { user, profileId } = await makeUser('google')
    const finish = () =>
      payload.update({ collection: 'profiles', id: profileId, data: { onboardingCompleted: true }, ...as(user) })
    const consent = (type: 'age_15_plus' | 'platform_terms') =>
      payload.create({
        collection: 'consents',
        data: { user: user.id, type, version: '1.0', grantedAt: new Date().toISOString() },
        ...as(user),
      })

    await consent('age_15_plus')
    await expect(finish()).rejects.toThrow(/podmínky užívání/)
    expect(vi.mocked(enqueueEmail)).not.toHaveBeenCalled()
    await consent('platform_terms')
    await finish()
    await vi.waitFor(() => expect(vi.mocked(enqueueEmail)).toHaveBeenCalledTimes(1))
    expect(vi.mocked(enqueueEmail).mock.calls[0][0]).toMatchObject({ to: user.email, legalDocuments: ['terms'] })
  })

  it('the attached documents carry the whole text', () => {
    const terms = legalAttachment('terms')
    expect(terms.filename).toContain(TERMS_VERSION)
    expect(terms.html).toContain(TERMS_ANNEX.title)
    for (const part of TERMS_PARTS)
      for (const article of part.articles) expect(terms.html).toContain(`${article.number}. ${article.title}`)
    const processing = legalAttachment('processing_terms')
    expect(processing.html).toContain('ZÁVĚREČNÁ UJEDNÁNÍ')
    expect(processing.html).toContain('<table>')
  })

  it('the worker takes the e-mail job, and only with documents it knows', () => {
    const job = (legalDocuments: string[]) => ({
      jobType: 'send-email',
      payload: { to: 'a@test.local', subject: 's', body: 'b', legalDocuments },
    })
    expect(payloadProblem(job(['terms', 'processing_terms']))).toBeNull()
    expect(payloadProblem(job(['../secret']))).not.toBeNull()
  })
})
