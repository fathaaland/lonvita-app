// @vitest-environment node
import { getPayload, Payload } from 'payload'
import config from '@/payload.config'

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/queue/queues', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/queue/queues')>()),
  enqueueEmail: vi.fn(async () => undefined),
  enqueueEmailBatches: vi.fn(async () => []),
  enqueueResidentMessage: vi.fn(async () => undefined),
}))

import { GET, POST } from '@/app/api/municipalities/[id]/messages/route'
import { enqueueEmailBatches, enqueueResidentMessage } from '@/lib/queue/queues'
import { RESIDENT_MESSAGES_PER_DAY } from '@/lib/residents/limits'

import { processResidentMessageJob } from '../../worker/src/processors/resident-message.processor'

let payload: Payload
const STAMP = Date.now()
type TestUser = { id: number; email: string; role: string }

/** Smlouva, příloha č. 2, 1.1: the obec writes to its residents through the platform. */
describe('The obec writes to its residents', () => {
  let obec: { id: number }
  let neighbour: { id: number }
  let admin: TestUser
  let resident: TestUser
  let muted: TestUser
  let unfinished: TestUser
  let foreigner: TestUser
  const users: number[] = []

  const makeObec = (name: string) =>
    payload.create({
      collection: 'municipalities',
      data: {
        name: `${name} ${STAMP}`,
        rulesForCreation: 'approved_organizers',
        lat: 49.4,
        lng: 15.2,
        eventRadiusKm: 15,
      } as never,
      overrideAccess: true,
    })
  const makeUser = async (name: string, municipality: number, profile: Record<string, unknown> = {}) => {
    const user = (await payload.create({
      collection: 'users',
      data: { email: `residents-${name}-${STAMP}@test.local`, password: 'test1234', role: 'user' },
      overrideAccess: true,
    })) as TestUser
    users.push(user.id)
    await payload.create({
      collection: 'profiles',
      data: { user: user.id, fullName: `Obyvatel ${name}`, municipality, onboardingCompleted: true, ...profile } as never,
      overrideAccess: true,
    })
    return user
  }
  const call = async (method: 'GET' | 'POST', user: TestUser, municipalityId: number, body?: unknown) => {
    const { token } = await payload.login({ collection: 'users', data: { email: user.email, password: 'test1234' } })
    const request = new Request(`http://localhost/api/municipalities/${municipalityId}/messages`, {
      method,
      headers: { Authorization: `JWT ${token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const context = { params: Promise.resolve({ id: String(municipalityId) }) }
    const response = await (method === 'GET' ? GET(request, context) : POST(request, context))
    return { status: response.status, json: await response.json() }
  }
  const noticesOf = async (user: TestUser) =>
    (await payload.find({ collection: 'notifications', where: { user: { equals: user.id } }, overrideAccess: true })).docs
  const mailed = () =>
    vi.mocked(enqueueEmailBatches).mock.calls.flatMap(([items]) => items.flatMap(({ data }) => data.recipients.map((r) => r.to)))

  const text = { title: 'Uzavírka mostu', message: 'Od pondělí bude most <b>zavřený</b>.' }

  beforeAll(async () => {
    payload = await getPayload({ config: await config })
    obec = await makeObec('Zprávy')
    neighbour = await makeObec('Sousední')
    admin = await makeUser('admin', obec.id)
    await payload.create({
      collection: 'user-roles',
      data: { user: admin.id, municipality: obec.id, role: 'municipality_admin' },
      overrideAccess: true,
    })
    resident = await makeUser('resident', obec.id)
    muted = await makeUser('muted', obec.id, { emailMuted: ['obec_message'] })
    unfinished = await makeUser('unfinished', obec.id, { onboardingCompleted: false })
    foreigner = await makeUser('foreigner', neighbour.id)
  }, 120_000)

  beforeEach(() => {
    vi.mocked(enqueueEmailBatches).mockClear()
    vi.mocked(enqueueResidentMessage).mockClear()
  })

  afterAll(async () => {
    for (const id of [obec.id, neighbour.id])
      await payload.delete({ collection: 'municipalities', id, overrideAccess: true }).catch(() => {})
    for (const id of users) await payload.delete({ collection: 'users', id, overrideAccess: true }).catch(() => {})
  })

  it('only the obec’s own admin — not a resident, not for another obec', async () => {
    expect((await call('POST', resident, obec.id, text)).status).toBe(403)
    expect((await call('GET', resident, obec.id)).status).toBe(403)
    expect((await call('POST', admin, neighbour.id, text)).status).toBe(403)
    expect((await call('POST', admin, obec.id, { title: ' ', message: 'x' })).status).toBe(400)
    expect(vi.mocked(enqueueResidentMessage)).not.toHaveBeenCalled()
  })

  it('reaches every resident in the app once, by e-mail those who didn’t switch it off — a repeated job adds nothing', async () => {
    expect((await call('GET', admin, obec.id)).json).toMatchObject({
      residents: 3,
      left: RESIDENT_MESSAGES_PER_DAY,
      messages: [],
    })
    const { status, json } = await call('POST', admin, obec.id, text)
    expect(status).toBe(201)
    const [job] = vi.mocked(enqueueResidentMessage).mock.calls[0]
    expect(String(job.messageId)).toBe(json.id)

    expect(await processResidentMessageJob(job, { enqueuedAt: Date.now() })).toEqual({ recipients: 3 })
    for (const user of [admin, resident, muted]) {
      const notices = await noticesOf(user)
      expect(notices).toHaveLength(1)
      expect(notices[0]).toMatchObject({ title: `Zprávy ${STAMP}: Uzavírka mostu`, message: text.message })
    }
    expect(await noticesOf(unfinished)).toHaveLength(0)
    expect(await noticesOf(foreigner)).toHaveLength(0)
    expect(mailed().sort()).toEqual([admin.email, resident.email].sort())
    // The obec's text is text, not markup.
    expect(vi.mocked(enqueueEmailBatches).mock.calls[0][0][0].data.body).toContain('&lt;b&gt;')

    expect(await processResidentMessageJob(job)).toMatchObject({ skipped: 'already_sent' })
    // A crash before the message was marked sent: the rerun writes no second copy.
    await payload.update({ collection: 'resident-messages', id: Number(json.id), data: { sentAt: null }, overrideAccess: true })
    await processResidentMessageJob(job)
    expect(await noticesOf(resident)).toHaveLength(1)

    const overview = (await call('GET', admin, obec.id)).json
    expect(overview.messages[0]).toMatchObject({ title: text.title, recipients: 3 })
    expect(overview.messages[0].sentAt).toBeTruthy()
  })

  it('a few a day at most, none from a read-only obec; nobody writes or changes the record over REST', async () => {
    for (let i = 1; i < RESIDENT_MESSAGES_PER_DAY; i++) expect((await call('POST', admin, obec.id, text)).status).toBe(201)
    expect((await call('POST', admin, obec.id, text)).status).toBe(429)

    const as = { overrideAccess: false as const, user: { ...admin, collection: 'users' } as never }
    await expect(
      payload.create({ collection: 'resident-messages', data: { municipality: obec.id, ...text } as never, ...as }),
    ).rejects.toThrow()
    const visible = await payload.find({ collection: 'resident-messages', ...as })
    expect(visible.totalDocs).toBe(RESIDENT_MESSAGES_PER_DAY)
    const foreign = await payload
      .find({
        collection: 'resident-messages',
        overrideAccess: false,
        user: { ...resident, collection: 'users' } as never,
      })
      .catch(() => ({ totalDocs: 0 }))
    expect(foreign.totalDocs).toBe(0)

    await payload.delete({ collection: 'resident-messages', where: { municipality: { equals: obec.id } }, overrideAccess: true })
    await payload.update({
      collection: 'municipalities',
      id: obec.id,
      data: { billingStatus: 'read_only' } as never,
      overrideAccess: true,
    })
    expect((await call('POST', admin, obec.id, text)).status).toBe(403)
  })
})
