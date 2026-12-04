import { getPayload, Payload } from 'payload'
import config from '@/payload.config'

import { describe, it, beforeAll, afterAll, expect, vi } from 'vitest'

vi.mock('@/lib/queue/queues', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/queue/queues')>()),
  enqueueEmailBatches: vi.fn(async () => []),
}))

import { enqueueEmailBatches } from '@/lib/queue/queues'

import { pickTips, sendEventTipsDigest, spotsLabel, tipsEmail, tipsJobIdPrefix } from '@/lib/notifications/event-tips'
import { unsubscribeToken } from '@/lib/email/unsubscribe'
import { UNLIMITED_CAPACITY } from '@/lib/capacity'

import { GET as unsubscribeGET, POST as unsubscribePOST } from '@/app/api/account/unsubscribe/route'

type Sent = { to: string; key?: string; subject?: string; body?: string; headers?: Record<string, string>; jobId?: string; priority?: number }

const sentMails = (): Sent[] =>
  vi
    .mocked(enqueueEmailBatches)
    .mock.calls.flatMap(([items]) =>
      items.flatMap(({ data, options }) => data.recipients.map((r) => ({ ...r, jobId: options?.jobId, priority: options?.priority }))),
    )

let payload: Payload
const STAMP = Date.now()
const DAY = 24 * 60 * 60 * 1000
const NOW = new Date()

describe('"Novinky a tipy na akce" — the e-mail digest of the home obec', () => {
  const ids = { obec: 0, otherObec: 0, emptyObec: 0, unpaidObec: 0, sport: 0, kultura: 0, zdravi: 0 }
  const users: Record<string, { id: number; email: string }> = {}
  const events: Record<string, number> = {}
  const title = (name: string) => `Tip ${name} ${STAMP}`

  const mailTo = (who: string) => sentMails().find((m) => m.to === users[who].email)
  /** The titles of the events of a body, in the order they appear. */
  const titlesIn = (body: string) =>
    Object.keys(events)
      .filter((name) => body.includes(title(name)))
      .sort((a, b) => body.indexOf(title(a)) - body.indexOf(title(b)))
  const makeDue = async (who: string) =>
    payload.db.updateMany({
      collection: 'profiles',
      where: { user: { equals: users[who].id } },
      data: { lastTipsSentAt: new Date(NOW.getTime() - 14 * DAY).toISOString() },
    })

  beforeAll(async () => {
    payload = await getPayload({ config: await config })
    const obec = (name: string) =>
      payload.create({
        collection: 'municipalities',
        data: { name: `${name} ${STAMP}`, rulesForCreation: 'approved_organizers', lat: 49.5661, lng: 15.9403, eventRadiusKm: 15 },
        overrideAccess: true,
      })
    ids.obec = (await obec('Tipov')).id
    ids.otherObec = (await obec('Jinov')).id
    ids.emptyObec = (await obec('Prázdnov')).id
    ids.unpaidObec = (await obec('Dlužnov')).id
    const category = (name: string, color: string) =>
      payload.create({ collection: 'event-categories', data: { name: `${name} ${STAMP}`, color }, overrideAccess: true })
    ids.sport = (await category('Sport', '#2E7D32')).id
    ids.kultura = (await category('Kultura', '#C2185B')).id
    ids.zdravi = (await category('Zdraví', '#1565C0')).id

    const createUser = async (
      name: string,
      { obec = ids.obec as number | null, interests = [] as number[], consent = true as boolean | 'revoked' } = {},
    ) => {
      const user = await payload.create({
        collection: 'users',
        data: { email: `tips-${name}-${STAMP}@test.local`, password: 'test1234', role: 'user' },
        overrideAccess: true,
      })
      await payload.create({
        collection: 'profiles',
        data: { user: user.id, fullName: `Tip ${name}`, municipality: obec, interests, onboardingCompleted: true },
        overrideAccess: true,
      })
      if (consent) {
        const grantedAt = new Date(NOW.getTime() - 30 * DAY).toISOString()
        await payload.create({
          collection: 'consents',
          data: { user: user.id, type: 'marketing', version: '1.0', grantedAt, ...(consent === 'revoked' ? { revokedAt: grantedAt } : {}) },
          overrideAccess: true,
        })
      }
      users[name] = user
      return user
    }
    const organizer = await createUser('organizer', { consent: false })
    await createUser('sporty', { interests: [ids.sport] })
    await createUser('plain')
    await createUser('cultured', { interests: [ids.sport, ids.kultura] })
    await createUser('noConsent', { interests: [ids.sport], consent: false })
    await createUser('revoked', { interests: [ids.sport], consent: 'revoked' })
    await createUser('homeless', { obec: null })
    await createUser('lonely', { obec: ids.emptyObec })
    await createUser('unpaid', { obec: ids.unpaidObec })
    for (const [who, obec] of [[organizer, ids.obec], [organizer, ids.otherObec], [organizer, ids.unpaidObec], [users.plain, ids.obec]] as const) {
      await payload.create({
        collection: 'user-roles',
        data: { user: who.id, municipality: obec, role: 'organizer' },
        overrideAccess: true,
      })
    }

    const event = async (
      name: string,
      days: number,
      categories: number[],
      extra: Record<string, unknown> = {},
    ) => {
      const doc = await payload.create({
        collection: 'events',
        data: {
          title: title(name),
          dateTime: new Date(NOW.getTime() + days * DAY).toISOString(),
          locationText: `Místo ${name}`,
          lat: 49.5661,
          lng: 15.9403,
          capacity: 20,
          organizer: organizer.id,
          municipality: ids.obec,
          categories,
          status: 'active',
          isPaid: false,
          registrationApprovalMode: 'manual',
          ...extra,
        },
        context: { skipNotifications: true },
        overrideAccess: true,
      })
      events[name] = doc.id
    }
    await event('kult', 2, [ids.kultura])
    await event('sport1', 3, [ids.sport])
    await event('sportKult', 5, [ids.sport, ids.kultura], { capacity: UNLIMITED_CAPACITY })
    await event('registered', 6, [ids.sport])
    await event('own', 7, [ids.kultura], { organizer: users.plain.id })
    await event('zdr2', 8, [ids.zdravi])
    await event('zdr3', 9, [ids.zdravi], { capacity: 2 })
    await event('zdr', 10, [ids.zdravi])
    // Never in it: past the 17 days, a draft, full, cancelled, another obec.
    await event('far', 25, [ids.sport])
    await event('draft', 4, [ids.sport], { isDraft: true })
    await event('full', 4, [ids.sport], { status: 'full' })
    await event('cancelled', 4, [ids.sport], { status: 'cancelled' })
    await event('elsewhere', 4, [ids.sport], { municipality: ids.otherObec })
    await event('unpaid', 4, [ids.sport], { municipality: ids.unpaidObec })
    // Read-only after the event exists — a read-only obec can't create one.
    await payload.update({
      collection: 'municipalities',
      id: ids.unpaidObec,
      data: { billingStatus: 'read_only' },
      overrideAccess: true,
      context: { skipNotifications: true },
    })

    await payload.create({
      collection: 'registrations',
      data: { event: events.registered, user: users.sporty.id, status: 'pending' },
      overrideAccess: true,
    })
  })

  afterAll(async () => {
    const eventIds = Object.values(events)
    await payload.delete({ collection: 'registrations', where: { event: { in: eventIds } }, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'events', where: { id: { in: eventIds } }, overrideAccess: true }).catch(() => {})
  })


  it('ranks by matched interests, fills up under "Další akce v obci" when fewer than 3 match, and skips what they are on', async () => {
    vi.mocked(enqueueEmailBatches).mockClear()
    const result = await sendEventTipsDigest(payload, NOW)
    expect(result.emails).toBeGreaterThanOrEqual(3)

    // Two of the sport events match; the registered one is out → filled up to six with the nearest others.
    const sporty = mailTo('sporty')!
    expect(titlesIn(sporty.body!)).toEqual(['sport1', 'sportKult', 'kult', 'own', 'zdr2', 'zdr3'])
    expect(sporty.body).toContain('Podle vašich zájmů')
    expect(sporty.body).toContain('Další akce v obci')
    expect(sporty.subject).toBe(`Co se chystá v obci Tipov ${STAMP}: ${title('sport1')} a další akce`)
    expect(sporty.body).toContain(`Vybráno podle vašich zájmů: Sport ${STAMP}`)
    expect(sporty.body).toContain('#2E7D32') // the category's own colour on its tag
    expect(sporty.body).toContain(`/akce/${events.sport1}`)
    expect(sporty.body).toContain('Bez omezení počtu míst')
    expect(sporty.body).toContain('Zbývají 2 místa')

    // Both interests on one event first; five match, so no fill-up.
    const cultured = mailTo('cultured')!
    expect(titlesIn(cultured.body!)).toEqual(['sportKult', 'kult', 'sport1', 'registered', 'own'])
    expect(cultured.body).not.toContain('Další akce v obci')

    // No interests: the nearest six, without their own event.
    const plain = mailTo('plain')!
    expect(titlesIn(plain.body!)).toEqual(['kult', 'sport1', 'sportKult', 'registered', 'zdr2', 'zdr3'])
    expect(plain.body).toContain('Akce ve vaší obci')
    expect(plain.body).toContain('Zobrazit všech 7 akcí')

    // The unpaid (read-only) obec has an event, but sends nothing.
    expect(result.obecInactive).toBeGreaterThanOrEqual(1)
    for (const who of ['organizer', 'noConsent', 'revoked', 'homeless', 'lonely', 'unpaid']) expect(mailTo(who)).toBeUndefined()
    for (const name of ['far', 'draft', 'full', 'cancelled', 'elsewhere', 'unpaid']) {
      expect(sentMails().some((m) => m.body?.includes(title(name)))).toBe(false)
    }
    expect(sporty.priority).toBe(10)
  })

  it('keys each copy by the week and remembers it: the same week sends nobody a second one', async () => {
    const prefix = tipsJobIdPrefix(NOW)
    expect(prefix).toMatch(/^tips-\d{4}-\d{2}$/)
    // Left over from the first test's run.
    const profile = await payload.find({
      collection: 'profiles',
      where: { user: { equals: users.plain.id } },
      depth: 0,
      overrideAccess: true,
      showHiddenFields: true,
    })
    expect(profile.docs[0].lastTipsSentAt).toBe(NOW.toISOString())
    expect(profile.docs[0].lastTipsEventIds).toEqual(['kult', 'sport1', 'sportKult', 'registered', 'zdr2', 'zdr3'].map((n) => String(events[n])))

    vi.mocked(enqueueEmailBatches).mockClear()

    await sendEventTipsDigest(payload, NOW)
    expect(mailTo('plain')).toBeUndefined()
    // A week on, still not due.
    await sendEventTipsDigest(payload, new Date(NOW.getTime() + 7 * DAY))
    expect(mailTo('plain')).toBeUndefined()
    vi.mocked(enqueueEmailBatches).mockClear()

    // Due again in the same week (a rerun after a crash): the same key, so the queue and the
    // sent-marker swallow it.
    await makeDue('plain')
    await sendEventTipsDigest(payload, NOW)
    expect(mailTo('plain')!.key).toBe(`${prefix}-email-${users.plain.id}`)
  })

  it('what the previous e-mail held goes last, or is left out when six others exist', async () => {
    // The previous test's rerun read the first e-mail as the previous one: zdr (never sent) first;
    // zdr3, sent before and the latest, no longer fits.
    expect(titlesIn(mailTo('plain')!.body!)).toEqual(['zdr', 'kult', 'sport1', 'sportKult', 'registered', 'zdr2'])
    vi.mocked(enqueueEmailBatches).mockClear()
    // And the one after brings zdr3 back first, leaving out zdr this time.
    await makeDue('plain')
    await sendEventTipsDigest(payload, NOW)
    expect(titlesIn(mailTo('plain')!.body!)).toEqual(['zdr3', 'kult', 'sport1', 'sportKult', 'registered', 'zdr2'])
  })

  it('a dry run (scripts/event-tips.ts) lists who would get what, and neither sends nor remembers anything', async () => {
    await makeDue('cultured')
    vi.mocked(enqueueEmailBatches).mockClear()
    const { planned } = await sendEventTipsDigest(payload, NOW, { dryRun: true })
    expect(vi.mocked(enqueueEmailBatches)).not.toHaveBeenCalled()
    const mine = planned.find((p) => p.to === users.cultured.email)!
    expect(mine.events).toEqual(['sportKult', 'kult', 'sport1', 'registered', 'own'].map(title))
    const profile = await payload.find({ collection: 'profiles', where: { user: { equals: users.cultured.id } }, depth: 0, overrideAccess: true })
    expect(new Date(profile.docs[0].lastTipsSentAt!).getTime()).toBeLessThan(NOW.getTime() - 13 * DAY)
  })

  it('no events in the obec, no e-mail', async () => {
    expect(mailTo('lonely')).toBeUndefined()
    const empty = pickTips([], { userId: '1', interests: [], lastEventIds: [], registeredEventIds: new Set() })
    expect(tipsEmail(empty, { obec: 'X', userId: '1', interests: [], categories: new Map() })).toBeNull()
    expect(spotsLabel(20, 3)).toBeNull()
    expect(spotsLabel(20, 19)).toBe('Zbývá poslední místo')
  })

  it('the unsubscribe link and the one-click header revoke the marketing consent without signing in', async () => {
    vi.mocked(enqueueEmailBatches).mockClear()
    await makeDue('sporty')
    await sendEventTipsDigest(payload, NOW)
    const mail = mailTo('sporty')!
    expect(mail.headers!['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click')
    const link = mail.headers!['List-Unsubscribe'].slice(1, -1)
    expect(mail.body).toContain(link.replace(/&/g, '&amp;'))
    expect(mail.body).toContain('Odhlásit jedním kliknutím')
    const url = new URL(link)
    expect(url.searchParams.get('t')).toBe(unsubscribeToken(users.sporty.id))

    // A link scanner's GET changes nothing.
    const page = await unsubscribeGET(new Request(url))
    expect(page.status).toBe(200)
    expect(await page.text()).toContain('Odhlásit odběr')
    const forged = new URL(url)
    forged.searchParams.set('u', String(users.cultured.id))
    expect((await unsubscribePOST(new Request(forged, { method: 'POST' }))).status).toBe(400)

    const done = await unsubscribePOST(new Request(url, { method: 'POST', body: 'List-Unsubscribe=One-Click' }))
    expect(done.status).toBe(200)
    const consents = await payload.find({
      collection: 'consents',
      where: { and: [{ user: { equals: users.sporty.id } }, { type: { equals: 'marketing' } }] },
      depth: 0,
      overrideAccess: true,
    })
    expect(consents.docs.every((c) => c.revokedAt)).toBe(true)
    // The forged one touched nobody.
    const other = await payload.find({
      collection: 'consents',
      where: { and: [{ user: { equals: users.cultured.id } }, { revokedAt: { exists: false } }] },
      depth: 0,
      overrideAccess: true,
    })
    expect(other.docs).toHaveLength(1)

    vi.mocked(enqueueEmailBatches).mockClear()
    await makeDue('sporty')
    await sendEventTipsDigest(payload, NOW)
    expect(mailTo('sporty')).toBeUndefined()
  })
})
