import { getPayload, Payload } from 'payload'
import config from '@/payload.config'

import { describe, it, beforeAll, afterAll, expect, vi } from 'vitest'

vi.mock('@/lib/queue/queues', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/queue/queues')>()),
  enqueueEmail: vi.fn(async () => undefined),
  enqueueEmailBatches: vi.fn(async () => []),
}))

import { enqueueEmail, enqueueEmailBatches } from '@/lib/queue/queues'

import { digestEmail, REGISTRATION_DIGEST_WINDOW_MS, windowStartOf } from '@/lib/notifications/registration-digest'

import { processRegistrationDigestJob } from '../../worker/src/processors/registration-digest.processor'

/** Every e-mail queued — one at a time, or each person in a broadcast's batch job. */
const sentMails = () => [
  ...vi.mocked(enqueueEmail).mock.calls.map(([data]) => data),
  ...vi
    .mocked(enqueueEmailBatches)
    .mock.calls.flatMap(([items]) =>
      items.flatMap(({ data }) => data.recipients.map(({ to }) => ({ to, subject: data.subject, body: data.body }))),
    ),
]
const clearMails = () => {
  vi.mocked(enqueueEmail).mockClear()
  vi.mocked(enqueueEmailBatches).mockClear()
}

let payload: Payload
const STAMP = Date.now()
const DAY = 24 * 60 * 60 * 1000

describe('Registration digest — one e-mail per window to the team, not one per sign-up', () => {
  let municipality: { id: number }
  let organizer: { id: number; email: string }
  const participants: { id: number; email: string }[] = []
  let eventId: number

  beforeAll(async () => {
    payload = await getPayload({ config: await config })
    municipality = await payload.create({
      collection: 'municipalities',
      data: { name: `Digest Obec ${STAMP}`, rulesForCreation: 'approved_organizers', lat: 49.5661, lng: 15.9403, eventRadiusKm: 15 },
      overrideAccess: true,
    })
    const category = await payload.create({
      collection: 'event-categories',
      data: { name: `Digest Category ${STAMP}` },
      overrideAccess: true,
    })
    const createUser = async (name: string) => {
      const user = await payload.create({
        collection: 'users',
        data: { email: `digest-${name}-${STAMP}@test.local`, password: 'test1234', role: 'user' },
        overrideAccess: true,
      })
      await payload.create({
        collection: 'profiles',
        data: { user: user.id, fullName: `Digest ${name}`, municipality: municipality.id, onboardingCompleted: true },
        overrideAccess: true,
      })
      return user
    }
    organizer = await createUser('organizer')
    await payload.create({
      collection: 'user-roles',
      data: { user: organizer.id, municipality: municipality.id, role: 'organizer' },
      overrideAccess: true,
    })
    for (const name of ['a', 'b', 'c']) participants.push(await createUser(name))

    const event = await payload.create({
      collection: 'events',
      data: {
        title: `Digest event ${STAMP}`,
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
        registrationApprovalMode: 'manual',
      },
      context: { skipNotifications: true },
      overrideAccess: true,
    })
    eventId = event.id
  })

  afterAll(async () => {
    await payload.delete({ collection: 'registrations', where: { event: { equals: eventId } }, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'events', id: eventId, overrideAccess: true }).catch(() => {})
  })

  it('reads one registration by name, several as a list with what waits for approval', () => {
    const details = { eventId: 1, when: '5. 12. 2026, 14:00', obec: 'Testov', taken: 3, capacity: 20 }
    const one = digestEmail('Výlet', [{ registrationId: 1, who: 'Jana', awaiting: ' Přihláška čeká na vaše schválení.' }], details)
    expect(one.subject).toBe('Přihláška čeká na vaše potvrzení: Výlet')
    expect(one.body).toContain('Jana')
    expect(one.body).toContain('Obsazeno: 3 z 20 míst.')
    expect(one.body).toContain('komunitní platforma obce Testov')
    expect(digestEmail('Výlet', [{ registrationId: 1, who: 'Jana' }], { ...details, capacity: null }).body).toContain('Přihlášeno celkem: 3.')
    const many = digestEmail('Výlet <b>', [
      { registrationId: 1, who: 'Jana', awaiting: 'x' },
      { registrationId: 2, who: 'Petr' },
      { registrationId: 3, who: 'Eva' },
    ], details)
    expect(many.subject).toBe('3 nové přihlášky: Výlet <b>')
    expect(many.body).toContain('přihlásili 3 lidé')
    expect(many.body).toContain('Výlet &lt;b&gt;')
    expect(many.body).toContain('1 z nich čeká na vaše potvrzení.')
  })

  it('sign-ups notify in-app at once, the first by e-mail at once too, and the window sends the rest in one e-mail without those who left', async () => {
    clearMails()
    const registrations = []
    for (const participant of participants) {
      registrations.push(
        await payload.create({
          collection: 'registrations',
          data: { event: eventId, user: participant.id, status: 'pending' },
          user: participant,
          overrideAccess: true,
        }),
      )
    }
    const windowEnd = windowStartOf(Date.now())

    // In-app per registration, right away.
    const inApp = await payload.find({
      collection: 'notifications',
      where: { and: [{ user: { equals: organizer.id } }, { title: { equals: 'Nová přihláška na akci' } }] },
      depth: 0,
      pagination: false,
      overrideAccess: true,
    })
    expect(inApp.totalDocs).toBe(3)
    // The first sign-up is e-mailed at once — an organizer acting on it straight away mustn't wait
    // for a digest that by then has nothing left to say. The others wait for the window.
    const toOrganizer = () => sentMails().filter((data) => data.to === organizer.email)
    expect(toOrganizer()).toHaveLength(1)
    expect(toOrganizer()[0].body).toContain('Digest a')
    expect(toOrganizer()[0].body).not.toContain('Digest b')

    // One of them changes their mind before the window closes.
    await payload.update({
      collection: 'registrations',
      id: registrations[2].id,
      data: { status: 'cancelled' },
      overrideAccess: true,
      context: { skipNotifications: true },
    })

    // The window the sign-ups fell in (and the one before, should the test have crossed its edge).
    const results = []
    for (const windowStart of [windowEnd - REGISTRATION_DIGEST_WINDOW_MS, windowEnd]) {
      results.push(await processRegistrationDigestJob({ eventId, windowStart }))
    }
    const mails = toOrganizer().slice(1)
    expect(mails.length).toBeGreaterThanOrEqual(1)
    const bodies = mails.map((data) => data.body).join('\n')
    expect(bodies).not.toContain('Digest a')
    expect(bodies).toContain('Digest b')
    expect(bodies).not.toContain('Digest c')
    expect(results.reduce((n, r) => n + r.emails, 0)).toBe(mails.length)

    // A retry finds the window already sent.
    clearMails()
    await processRegistrationDigestJob({ eventId, windowStart: windowEnd })
    expect(toOrganizer()).toHaveLength(0)
  })
})
