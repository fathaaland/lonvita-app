// @vitest-environment node
import { getPayload, Payload } from 'payload'
import config from '@/payload.config'

import { describe, it, beforeAll, afterAll, beforeEach, expect, vi } from 'vitest'

vi.mock('@/lib/queue/queues', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/queue/queues')>()),
  enqueueEmail: vi.fn(async () => undefined),
  enqueueEmailBatches: vi.fn(async () => []),
}))

import { enqueueEmail, enqueueEmailBatches } from '@/lib/queue/queues'

import { sendNotification, sendNotificationToMany } from '@/collections/shared/notify'
import { categoriesVisibleTo, NOTIFICATION_CATEGORIES } from '@/lib/notifications/categories'

/** Every e-mail handed to the queue, one at a time or in a broadcast's batch. */
const sentMails = () => [
  ...vi.mocked(enqueueEmail).mock.calls.map(([job]) => job),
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

describe('E-mail notifications by circle — the app always gets everything', () => {
  const makeUser = async (name: string, profile: Record<string, unknown> = {}) => {
    const user = await payload.create({
      collection: 'users',
      data: { email: `notify-cat-${name}-${STAMP}@test.local`, password: 'test1234', role: 'user' },
      overrideAccess: true,
    })
    await payload.create({
      collection: 'profiles',
      data: { user: user.id, fullName: `Notify ${name}`, ...profile },
      overrideAccess: true,
    })
    return user
  }

  const send = (userId: number, category: 'my_events' | 'my_registrations' | 'obec_billing') =>
    sendNotification(payload, {
      userId,
      category,
      title: `t-${category}`,
      message: 'm',
      email: { subject: `s-${category}`, body: '<p>b</p>' },
    })

  const inApp = async (userId: number) =>
    (await payload.find({ collection: 'notifications', where: { user: { equals: userId } }, depth: 0, overrideAccess: true })).totalDocs

  beforeAll(async () => {
    payload = await getPayload({ config })
  })
  afterAll(async () => {
    await payload.destroy?.()
  })
  beforeEach(clearMails)

  it('a circle switched off sends no e-mail, the others still do, the app gets both', async () => {
    const user = await makeUser('muted', { emailMuted: ['my_events'] })
    await send(user.id, 'my_events')
    await send(user.id, 'my_registrations')
    expect(sentMails().map((job) => job.subject)).toEqual(['s-my_registrations'])
    expect(await inApp(user.id)).toBe(2)
  })

  it('the app gets the notification even with the old in-app switch off or all e-mail off', async () => {
    const user = await makeUser('allmail', { notifyEmail: false, notifyInApp: false })
    await send(user.id, 'my_registrations')
    expect(sentMails()).toHaveLength(0)
    expect(await inApp(user.id)).toBe(1)
  })

  it('a locked circle cannot be switched off', async () => {
    const user = await makeUser('locked')
    const profile = (await payload.find({ collection: 'profiles', where: { user: { equals: user.id } }, overrideAccess: true })).docs[0]
    await expect(
      payload.update({ collection: 'profiles', id: profile.id, data: { emailMuted: ['obec_billing'] as never }, overrideAccess: true }),
    ).rejects.toThrow()
    await send(user.id, 'obec_billing')
    expect(sentMails()).toHaveLength(1)
  })

  it('a broadcast run twice under one prefix leaves each recipient one copy, and skips a deleted account', async () => {
    const [first, second] = [await makeUser('bulk-1'), await makeUser('bulk-2')]
    const gone = await makeUser('bulk-gone')
    await payload.delete({ collection: 'profiles', where: { user: { equals: gone.id } }, overrideAccess: true })
    await payload.delete({ collection: 'users', id: gone.id, overrideAccess: true })
    const broadcast = () =>
      sendNotificationToMany(
        payload,
        [first.id, second.id, gone.id],
        { category: 'my_registrations', title: 't-bulk', message: 'm', email: { subject: 's-bulk', body: '<p>b</p>' } },
        { jobIdPrefix: `bulk-${STAMP}` },
      )

    expect(await broadcast()).toEqual({ inApp: 2, emails: 2 })
    // The rerun after a crash: nothing new in the app, the same job ids for the queue to swallow.
    expect(await broadcast()).toMatchObject({ inApp: 0 })
    expect(await inApp(first.id)).toBe(1)
    expect(await inApp(second.id)).toBe(1)
    // One batch job for both, each person keyed as their own job used to be; the rerun's job has the same id.
    const [[firstRun], [rerun]] = vi.mocked(enqueueEmailBatches).mock.calls
    expect(firstRun).toHaveLength(1)
    expect(firstRun[0].data.recipients.map((r) => r.key)).toEqual([`bulk-${STAMP}-email-${first.id}`, `bulk-${STAMP}-email-${second.id}`])
    expect(rerun[0].options?.jobId).toBe(firstRun[0].options?.jobId)
  })

  it('shows each person only the circles that concern them', () => {
    const keys = (a: { organizer: boolean; obecAdmin: boolean }) => categoriesVisibleTo(a).map((c) => c.key)
    expect(keys({ organizer: false, obecAdmin: false })).not.toContain('my_events')
    expect(keys({ organizer: false, obecAdmin: false })).not.toContain('obec_requests')
    expect(keys({ organizer: true, obecAdmin: false })).toContain('my_events')
    expect(keys({ organizer: true, obecAdmin: false })).not.toContain('obec_requests')
    expect(keys({ organizer: true, obecAdmin: true })).toContain('obec_requests')
    // What can't be switched off is never offered as a switch.
    for (const c of NOTIFICATION_CATEGORIES.filter((c) => c.locked)) {
      expect(keys({ organizer: true, obecAdmin: true })).not.toContain(c.key)
    }
  })
})
