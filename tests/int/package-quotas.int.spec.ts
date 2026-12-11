// @vitest-environment node
import { getPayload, Payload } from 'payload'
import config from '@/payload.config'

import { describe, it, beforeAll, afterAll, expect, vi } from 'vitest'

vi.mock('@/lib/queue/queues', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/queue/queues')>()),
  enqueueSms: vi.fn(async () => undefined),
  enqueueEmail: vi.fn(async () => undefined),
  enqueueEmailBatches: vi.fn(async () => undefined),
  enqueueImportEvents: vi.fn(async () => undefined),
}))

import { POST as orderRoute } from '@/app/api/municipalities/[id]/package-orders/route'
import { GET as usageRoute } from '@/app/api/municipalities/[id]/package-usage/route'
import { POST as decideRoute } from '@/app/api/superadmin/package-orders/[id]/decide/route'
import { sendCancellationSms } from '@/collections/shared/notify'
import { ensureMunicipalityOrganization } from '@/collections/Organizations'
import { decidePackageOrder, PackageOrderError, requestPackageOrder } from '@/lib/billing/package-orders'
import { checkScrapingRunsAlerts, scrapingRunsUsageOf } from '@/lib/billing/scraping-runs'
import { smsUsageOf } from '@/lib/billing/sms'
import { claimSmsParts } from '@/lib/billing/sms-ledger'
import { clearSmsReservations } from '@/lib/billing/sms-reservations'
import { loadImportContext } from '@/lib/import/pipeline'
import { aiImportNotSubscribed } from '@/lib/import/routes'
import { aiRefusalFor } from '@/lib/import/usage'
import { getPackageUsage, packageUsageCsv } from '@/lib/services/package-usage'
import { recordEmailUsage } from '@/lib/usage/email-usage'
import { recordUsageEvent } from '@/lib/usage/record-usage'
import { createLocalReq } from 'payload'

let payload: Payload
const STAMP = Date.now()

/**
 * The packages an obec buys hold as sold: the yearly reads of the event import stop the AI once used up
 * (until a bigger package or a top-up), what the obec orders is applied only once the platform confirms
 * it, each obec of a mikroregion spends only its own SMS, and the obec sees who of it mails, texts and
 * reads how much.
 */
describe('Package quotas, orders and the obec’s overview', () => {
  const obce: number[] = []
  const users: number[] = []
  let obec: number
  let admin: { id: number; email: string }
  let organizer: { id: number; email: string }

  const user = async (name: string) => {
    const u = await payload.create({
      collection: 'users',
      data: { email: `quota-${name}-${STAMP}@test.local`, password: 'test1234', role: 'user' },
      overrideAccess: true,
    })
    users.push(u.id)
    return u as { id: number; email: string }
  }
  const municipality = async (name: string, data: Record<string, unknown> = {}) => {
    const m = await payload.create({
      collection: 'municipalities',
      data: {
        name: `Kvóty ${name} ${STAMP}`,
        lat: 49.4,
        lng: 15.2,
        eventRadiusKm: 15,
        rulesForCreation: 'approved_organizers',
        ...data,
      } as never,
      overrideAccess: true,
    })
    obce.push(m.id)
    return m.id
  }
  const setObec = (id: number, data: Record<string, unknown>) =>
    payload.update({ collection: 'municipalities', id, data, overrideAccess: true })

  /** A run of the import in which the AI answered (or, `failed`, didn't). */
  const aiRun = async (municipalityId: number, organizationId: number | null = null, failed = false) => {
    const run = await payload.create({
      collection: 'import-runs',
      data: {
        municipality: municipalityId,
        organization: organizationId,
        trigger: 'text',
        status: 'success',
        startedAt: new Date().toISOString(),
      } as never,
      overrideAccess: true,
    })
    await recordUsageEvent(payload, {
      municipalityId,
      organizationId,
      importRunId: run.id,
      status: failed ? 'error' : 'success',
      provider: 'anthropic',
      model: 'claude-haiku-5-5',
      operationType: 'event_import',
      source: 'worker',
      usage: { kind: 'tokens', inputTokens: 1000, outputTokens: 100 },
    })
  }

  /** Calls a route as `who` (role as given) — the routes read the user through the auth strategies. */
  const as = async <T>(who: { id: number; email: string; role?: string } | null, call: () => Promise<T>): Promise<T> => {
    const strategies = payload.authStrategies
    payload.authStrategies = [
      {
        name: 'test',
        authenticate: async () => ({ user: who ? ({ role: 'user', ...who, collection: 'users' } as never) : null }),
      },
    ]
    try {
      return await call()
    } finally {
      payload.authStrategies = strategies
    }
  }
  const order = (who: { id: number; email: string }, body: unknown) =>
    as(
      who,
      async () =>
        (await orderRoute(
          new Request('http://test.local/api/x', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          }),
          { params: Promise.resolve({ id: String(obec) }) },
        ))!,
    )
  const decide = (who: { id: number; email: string; role?: string }, orderId: number, decision: 'confirm' | 'reject') =>
    as(
      who,
      async () =>
        (await decideRoute(
          new Request('http://test.local/api/x', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ decision }),
          }),
          { params: Promise.resolve({ id: String(orderId) }) },
        ))!,
    )

  beforeAll(async () => {
    payload = await getPayload({ config: await config })
    obec = await municipality('obec', { importAiEnabled: true, scrapingRunsOverride: 2, smsEnabled: true })
    admin = await user('admin')
    organizer = await user('organizer')
    await payload.create({
      collection: 'user-roles',
      data: { user: admin.id, municipality: obec, role: 'municipality_admin' },
      overrideAccess: true,
    })
  }, 120_000)

  afterAll(async () => {
    for (const id of obce) {
      await clearSmsReservations(id).catch(() => {})
      for (const collection of ['sms-messages', 'usage-events', 'email-usage', 'package-orders', 'import-runs'] as const) {
        await payload.delete({ collection, where: { municipality: { equals: id } }, overrideAccess: true }).catch(() => {})
      }
    }
    await payload
      .delete({ collection: 'microregions', where: { name: { like: `Kvóty ${STAMP}` } }, overrideAccess: true })
      .catch(() => {})
    for (const id of obce) await payload.delete({ collection: 'municipalities', id, overrideAccess: true }).catch(() => {})
    await payload.delete({ collection: 'profiles', where: { user: { in: users } }, overrideAccess: true }).catch(() => {})
    for (const id of users) await payload.delete({ collection: 'users', id, overrideAccess: true }).catch(() => {})
  })

  // ---------------------------------------------------------------------------------------------
  // Reads with the AI
  // ---------------------------------------------------------------------------------------------

  it('counts a read only when the AI answered — and once the year’s reads are used up, the AI is not asked', async () => {
    await aiRun(obec)
    await aiRun(obec, null, true) // failed before the AI answered — not a read
    let usage = await scrapingRunsUsageOf(payload, obec, new Date())
    expect(usage).toMatchObject({ quota: 2, used: 1, remaining: 1 })
    expect(await aiRefusalFor(payload, (await loadImportContext(payload, obec))!)).toBeNull()

    await aiRun(obec)
    usage = await scrapingRunsUsageOf(payload, obec, new Date())
    expect(usage).toMatchObject({ used: 2, remaining: 0 })
    const context = (await loadImportContext(payload, obec))!
    expect(context.runsLeft).toBe(0)
    expect(await aiRefusalFor(payload, context)).toBe('runs_used_up')

    // A pasted program or a file is refused straight away, not after the read.
    const refused = await aiImportNotSubscribed(payload, String(obec))
    expect(refused?.status).toBe(403)
    expect(await refused?.json()).toMatchObject({ code: 'runs_used_up' })
  })

  it('tells the obec’s admins at 100 % — once', async () => {
    const told = () =>
      payload.count({
        collection: 'notifications',
        where: { and: [{ user: { equals: admin.id } }, { title: { like: 'roční objem je vyčerpaný' } }] },
        overrideAccess: true,
      })
    await checkScrapingRunsAlerts(payload, obec, new Date())
    await checkScrapingRunsAlerts(payload, obec, new Date())
    expect((await told()).totalDocs).toBe(1)
  })

  // ---------------------------------------------------------------------------------------------
  // Orders
  // ---------------------------------------------------------------------------------------------

  it('the obec’s admin orders more reads; only the platform’s confirmation applies them', async () => {
    // An organizer (no admin role in the obec) orders nothing — they ask the obec.
    expect((await order(organizer, { service: 'scraping', kind: 'runs_topup' })).status).toBe(403)

    const ordered = await order(admin, { service: 'scraping', kind: 'runs_topup' })
    expect(ordered.status).toBe(201)
    const { order: created } = (await ordered.json()) as { order: { id: number } }
    // The same once more while it waits — refused.
    expect((await order(admin, { service: 'scraping', kind: 'runs_topup' })).status).toBe(409)
    // Not applied before it's confirmed.
    expect((await scrapingRunsUsageOf(payload, obec, new Date())).remaining).toBe(0)

    // Only a platform admin decides.
    expect((await decide(admin, created.id, 'confirm')).status).toBe(403)
    expect((await decide({ ...admin, role: 'admin' }, created.id, 'confirm')).status).toBe(200)
    // Twice is still once.
    expect((await decide({ ...admin, role: 'admin' }, created.id, 'confirm')).status).toBe(409)

    const usage = await scrapingRunsUsageOf(payload, obec, new Date())
    expect(usage).toMatchObject({ topupRuns: 100, quota: 102, remaining: 100 })
    expect(await aiRefusalFor(payload, (await loadImportContext(payload, obec))!)).toBeNull()
  })

  it('a bigger SMS package: the whole of its quota for the year — refused if the package changed meanwhile', async () => {
    const asked = await requestPackageOrder(payload, {
      municipalityId: obec,
      userId: admin.id,
      service: 'sms',
      kind: 'upgrade',
      toPackage: 'm',
    })
    expect(asked).toMatchObject({ fromPackage: 's', toPackage: 'm', priceCzk: 5_400 })
    // The platform set L by hand in the meantime — the order no longer fits.
    await setObec(obec, { smsPackage: 'l' })
    await expect(
      decidePackageOrder(payload, { orderId: asked.id, userId: admin.id, decision: 'confirm' }),
    ).rejects.toBeInstanceOf(PackageOrderError)
    await decidePackageOrder(payload, { orderId: asked.id, userId: admin.id, decision: 'reject', note: 'Balíček už máte vyšší.' })

    await setObec(obec, { smsPackage: 's' })
    const again = await requestPackageOrder(payload, {
      municipalityId: obec,
      userId: admin.id,
      service: 'sms',
      kind: 'upgrade',
      toPackage: 'm',
    })
    await decidePackageOrder(payload, { orderId: again.id, userId: admin.id, decision: 'confirm' })
    expect((await smsUsageOf(payload, obec, new Date())).quota).toBe(3_600)
  })

  it('a suspended obec orders nothing', async () => {
    await setObec(obec, { billingStatus: 'suspended' })
    try {
      await expect(
        requestPackageOrder(payload, {
          municipalityId: obec,
          userId: admin.id,
          service: 'scraping',
          kind: 'upgrade',
          toPackage: 'm',
        }),
      ).rejects.toMatchObject({ status: 403 })
    } finally {
      await setObec(obec, { billingStatus: 'active' })
    }
  })

  // ---------------------------------------------------------------------------------------------
  // Mikroregion: each obec its own SMS
  // ---------------------------------------------------------------------------------------------

  it('in a mikroregion, one obec out of SMS doesn’t stop the other’s', async () => {
    const a = await municipality('A', { smsEnabled: true, smsQuotaOverride: 2 })
    const b = await municipality('B', { smsEnabled: true, smsQuotaOverride: 2 })
    await payload.create({
      collection: 'microregions',
      data: { name: `Kvóty ${STAMP} region`, municipalities: [a, b] } as never,
      overrideAccess: true,
    })
    const recipients: number[] = []
    for (let i = 0; i < 2; i++) {
      const u = await user(`sms-${i}`)
      recipients.push(u.id)
      await payload.create({
        collection: 'profiles',
        data: { user: u.id, fullName: `SMS ${i}`, phone: `+42077${String(STAMP).slice(-5)}${i}`, notifySms: true } as never,
        overrideAccess: true,
      })
    }
    // A spends its whole quota and its overage cap (2 + 1).
    for (let i = 0; i < 3; i++) {
      expect(
        (await claimSmsParts(payload, { municipalityId: a, requestId: `event-cancelled-used-${STAMP}-${i}`, parts: 1 })).decision,
      ).toBe('send')
    }
    // A cancellation of A's event: nobody texted (they hear it by e-mail and in the app).
    expect(await sendCancellationSms(payload, a, recipients, 'Ples', `event-cancelled-a-${STAMP}`)).toEqual({
      wanted: 2,
      queued: 0,
      withheld: 2,
    })
    // B, in the same mikroregion, still texts from its own quota.
    expect(await sendCancellationSms(payload, b, recipients, 'Ples', `event-cancelled-b-${STAMP}`)).toMatchObject({ queued: 2 })
  })

  // ---------------------------------------------------------------------------------------------
  // E-mails and the overview
  // ---------------------------------------------------------------------------------------------

  it('counts e-mails about the obec’s events by who sent them — once per send, never another obec’s organizer', async () => {
    const neighbour = await municipality('soused')
    const owner = await user('owner')
    const cafe = await payload.create({
      collection: 'organizations',
      data: { name: `Kavárna ${STAMP}`, type: 'business', owner: owner.id, municipality: obec },
      overrideAccess: true,
    })
    const foreign = await payload.create({
      collection: 'organizations',
      data: { name: `Cizí spolek ${STAMP}`, type: 'business', owner: owner.id, municipality: neighbour },
      overrideAccess: true,
    })
    const obecOrganization = Number(await ensureMunicipalityOrganization(await createLocalReq({}, payload), obec))

    await recordEmailUsage(
      payload,
      { municipalityId: obec, organizationId: cafe.id, eventId: 1, kind: 'message' },
      30,
      `test-${STAMP}-1`,
    )
    // A retried job — the same send again.
    await recordEmailUsage(
      payload,
      { municipalityId: obec, organizationId: cafe.id, eventId: 1, kind: 'message' },
      30,
      `test-${STAMP}-1`,
    )
    await recordEmailUsage(
      payload,
      { municipalityId: obec, organizationId: obecOrganization, eventId: 2, kind: 'cancellation' },
      12,
      `test-${STAMP}-2`,
    )
    await recordEmailUsage(
      payload,
      { municipalityId: obec, organizationId: foreign.id, eventId: 3, kind: 'change' },
      5,
      `test-${STAMP}-3`,
    )

    const usage = await getPackageUsage(payload, obec, new Date())
    const cafeRow = usage.rows.find((r) => r.organizationId === cafe.id)!
    expect(cafeRow.emails).toBe(30)
    // The obec's own organization is the obec; another obec's organizer counts as the obec's own row.
    expect(usage.rows.find((r) => r.kind === 'obec')!.emails).toBe(17)
    expect(usage.rows.some((r) => r.organizationId === foreign.id)).toBe(false)
    expect(usage.totals.emails).toBe(47)
    expect(usage.emailsByKind.find((k) => k.kind === 'message')).toMatchObject({ recipients: 30, label: 'Zpráva pořadatele' })

    // Month by month, per who — the chart's data.
    const thisMonth = usage.months[usage.months.length - 1]
    expect(thisMonth.emails[cafeRow.key]).toBe(30)
    // The reads of this year (two, both the obec's) and the quotas and pace.
    expect(usage.totals.aiRuns).toBe(2)
    expect(usage.quotas).toMatchObject({ sms: 3_600, aiRuns: 102 })
    expect(usage.forecast.aiRuns).toMatchObject({ quota: 102, used: 2 })

    const csv = packageUsageCsv(usage)
    expect(csv).toContain('E-maily')
    expect(csv).toContain(`Kavárna ${STAMP}`)
    expect(csv).not.toMatch(/token/i)
  })

  it('the CSV and the previous year — for the obec’s admins only', async () => {
    const get = (who: { id: number; email: string } | null, query = '') =>
      as(who, () =>
        usageRoute(new Request(`http://test.local/api/municipalities/x/package-usage${query}`), {
          params: Promise.resolve({ id: String(obec) }),
        }),
      )
    const csv = await get(admin, '?format=csv')
    expect(csv.status).toBe(200)
    expect(csv.headers.get('content-type')).toContain('text/csv')
    const previous = await get(admin, '?period=previous')
    expect(previous.status).toBe(200)
    expect((await previous.json()).totals).toMatchObject({ smsParts: 0, aiRuns: 0, emails: 0 })
    expect((await get(organizer, '?format=csv')).status).toBe(403)
  })
})
