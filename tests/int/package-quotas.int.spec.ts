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
import { aiCreditOf, checkAiCreditAlerts } from '@/lib/billing/ai-credit'
import { creditUsdForPrice, DEFAULT_CATALOG, getBillingCatalog } from '@/lib/billing/catalog'
import { smsUsageOf } from '@/lib/billing/sms'
import { claimSmsParts } from '@/lib/billing/sms-ledger'
import { clearSmsReservations } from '@/lib/billing/sms-reservations'
import { loadImportContext } from '@/lib/import/pipeline'
import { aiImportNotSubscribed } from '@/lib/import/routes'
import { aiRefusalFor } from '@/lib/import/usage'
import { getMunicipalityServices } from '@/lib/services/municipality-services'
import { getPackageUsage, packageUsageCsv } from '@/lib/services/package-usage'
import { recordEmailUsage } from '@/lib/usage/email-usage'
import { recordUsageEvent } from '@/lib/usage/record-usage'
import { createLocalReq } from 'payload'

let payload: Payload
const STAMP = Date.now()

/**
 * The packages an obec buys hold as sold: the yearly AI credit of the event import stops the AI once used up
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
  /** `inputTokens` of Claude Sonnet 5.5 at $2 a million — a quarter of a million is $0.50. */
  const aiRun = async (
    municipalityId: number,
    organizationId: number | null = null,
    { failed = false, inputTokens = 250_000 }: { failed?: boolean; inputTokens?: number } = {},
  ) => {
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
      model: 'claude-sonnet-5-5',
      operationType: 'event_import',
      source: 'worker',
      usage: { kind: 'tokens', inputTokens, outputTokens: 0 },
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
    obec = await municipality('obec', { importAiEnabled: true, scrapingCreditUsdOverride: 1, smsEnabled: true })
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
  // The AI credit
  // ---------------------------------------------------------------------------------------------

  it('a package’s credit is the set share of its price, at the set rate', () => {
    // 5 400 Kč × 30 % / 22.7 Kč
    expect(creditUsdForPrice(DEFAULT_CATALOG, DEFAULT_CATALOG.scrapingPackages.s.yearlyPriceCzk)).toBeCloseTo(71.37, 2)
    expect(creditUsdForPrice({ scrapingAiSharePercent: 100, usdCzkRate: 22.7 }, 5_400)).toBeCloseTo(237.89, 2)
    // No rate — no credit, never an endless one.
    expect(creditUsdForPrice({ scrapingAiSharePercent: 30, usdCzkRate: 0 }, 5_400)).toBe(0)
  })

  it('takes the real cost of each call off the obec’s own credit — used up, the AI is not asked', async () => {
    await aiRun(obec)
    await aiRun(obec, null, { failed: true, inputTokens: 0 }) // never answered, cost nothing
    let credit = await aiCreditOf(payload, obec, new Date())
    expect(credit.totalUsd).toBe(1)
    expect(credit.usedUsd).toBeCloseTo(0.5)
    expect(await aiRefusalFor(payload, (await loadImportContext(payload, obec))!)).toBeNull()

    await aiRun(obec)
    credit = await aiCreditOf(payload, obec, new Date())
    expect(credit.remainingUsd).toBeCloseTo(0)
    const context = (await loadImportContext(payload, obec))!
    expect(await aiRefusalFor(payload, context)).toBe('credit_used_up')

    // A pasted program or a file is refused straight away, not after the read.
    const refused = await aiImportNotSubscribed(payload, String(obec))
    expect(refused?.status).toBe(403)
    expect(await refused?.json()).toMatchObject({ code: 'credit_used_up' })
  })

  it('one obec’s spending never touches another’s credit, though they share the API key', async () => {
    const other = await municipality('jiná', { importAiEnabled: true, scrapingCreditUsdOverride: 2 })
    expect(await aiCreditOf(payload, other, new Date())).toMatchObject({ usedUsd: 0, remainingUsd: 2 })
    expect((await getPackageUsage(payload, other, new Date())).totals.aiCredit).toBe(0)

    await aiRun(other)
    expect((await getPackageUsage(payload, other, new Date())).totals.aiCredit).toBe(25)
    // The first obec is still at its own hundred percent — and still without the AI.
    expect((await getPackageUsage(payload, obec, new Date())).totals.aiCredit).toBe(100)
    expect(await aiRefusalFor(payload, (await loadImportContext(payload, other))!)).toBeNull()
    expect(await aiRefusalFor(payload, (await loadImportContext(payload, obec))!)).toBe('credit_used_up')
  })

  it('tells the obec’s admins at 100 % — once', async () => {
    const told = () =>
      payload.count({
        collection: 'notifications',
        where: { and: [{ user: { equals: admin.id } }, { title: { like: 'roční kredit na AI je vyčerpaný' } }] },
        overrideAccess: true,
      })
    await checkAiCreditAlerts(payload, obec, new Date())
    await checkAiCreditAlerts(payload, obec, new Date())
    expect((await told()).totalDocs).toBe(1)
  })

  // ---------------------------------------------------------------------------------------------
  // Orders
  // ---------------------------------------------------------------------------------------------

  it('the obec’s admin orders more credit; only the platform’s confirmation applies them', async () => {
    // An organizer (no admin role in the obec) orders nothing — they ask the obec.
    expect((await order(organizer, { service: 'scraping', kind: 'runs_topup' })).status).toBe(403)

    const ordered = await order(admin, { service: 'scraping', kind: 'runs_topup' })
    expect(ordered.status).toBe(201)
    const { order: created } = (await ordered.json()) as { order: { id: number } }
    // The same once more while it waits — refused.
    expect((await order(admin, { service: 'scraping', kind: 'runs_topup' })).status).toBe(409)
    // Not applied before it's confirmed.
    expect((await aiCreditOf(payload, obec, new Date())).remainingUsd).toBeCloseTo(0)

    // Only a platform admin decides.
    expect((await decide(admin, created.id, 'confirm')).status).toBe(403)
    expect((await decide({ ...admin, role: 'admin' }, created.id, 'confirm')).status).toBe(200)
    // Twice is still once.
    expect((await decide({ ...admin, role: 'admin' }, created.id, 'confirm')).status).toBe(409)

    const catalog = await getBillingCatalog(payload)
    const bought = creditUsdForPrice(catalog, catalog.scrapingRunsTopup.priceCzk)
    expect(bought).toBeGreaterThan(0)
    const credit = await aiCreditOf(payload, obec, new Date())
    expect(credit.topupUsd).toBeCloseTo(bought)
    expect(credit.remainingUsd).toBeCloseTo(bought)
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

  /** Asks for and confirms a bigger package or a top-up, as the obec and the platform would. */
  const buy = async (
    municipalityId: number,
    what: { service: 'sms' | 'scraping'; kind: 'upgrade' | 'runs_topup'; toPackage?: 'm' | 'l' },
  ) => {
    const asked = await requestPackageOrder(payload, { municipalityId, userId: admin.id, ...what })
    await decidePackageOrder(payload, { orderId: asked.id, userId: admin.id, decision: 'confirm' })
    return asked
  }
  const percentOf = async (id: number) => (await getPackageUsage(payload, id, new Date())).totals.aiCredit!

  it('a bigger package shows in the overview at once: what was used stays, its share of the credit falls', async () => {
    const id = await municipality('navýšení', { importAiEnabled: true, scrapingPackage: 's' })
    // S is $71.37: ten reads of a million tokens are $20 — 28 %.
    for (let i = 0; i < 10; i++) await aiRun(id, null, { inputTokens: 1_000_000 })
    const s = creditUsdForPrice(DEFAULT_CATALOG, 5_400)
    expect(await percentOf(id)).toBeCloseTo((20 / s) * 100, 1)

    await buy(id, { service: 'scraping', kind: 'upgrade', toPackage: 'm' })
    const m = creditUsdForPrice(DEFAULT_CATALOG, 12_000)
    expect(await aiCreditOf(payload, id, new Date())).toMatchObject({
      package: 'm',
      usedUsd: expect.closeTo(20, 6),
      totalUsd: expect.closeTo(m, 6),
    })
    expect(await percentOf(id)).toBeCloseTo((20 / m) * 100, 1)

    // And a top-up on it adds to the bigger package, not to the old one.
    await buy(id, { service: 'scraping', kind: 'runs_topup' })
    const catalog = await getBillingCatalog(payload)
    const all = m + creditUsdForPrice(catalog, catalog.scrapingRunsTopup.priceCzk)
    expect((await aiCreditOf(payload, id, new Date())).remainingUsd).toBeCloseTo(all - 20, 6)
    expect(await percentOf(id)).toBeCloseTo((20 / all) * 100, 1)

    // The superadmin's card reads the same numbers.
    const services = await getMunicipalityServices(payload, id, new Date())
    expect(services.scraping).toMatchObject({ package: 'm', creditToppedUp: true, creditUsedUp: false })
    expect(services.scraping.creditUsedPercent).toBeCloseTo(await percentOf(id), 2)
  })

  it('an obec with an amount set by hand gets what it paid for on top of it', async () => {
    const id = await municipality('ručně', {
      importAiEnabled: true,
      scrapingPackage: 's',
      scrapingCreditUsdOverride: 100,
      smsEnabled: true,
      smsPackage: 's',
      smsQuotaOverride: 2_000,
    })
    await buy(id, { service: 'scraping', kind: 'upgrade', toPackage: 'l' })
    expect((await aiCreditOf(payload, id, new Date())).totalUsd).toBe(
      Math.ceil(100 + creditUsdForPrice(DEFAULT_CATALOG, 26_400 - 5_400)),
    )
    await buy(id, { service: 'sms', kind: 'upgrade', toPackage: 'm' })
    const { smsPackages } = DEFAULT_CATALOG
    expect((await smsUsageOf(payload, id, new Date())).quota).toBe(2_000 + smsPackages.m.quota - smsPackages.s.quota)
  })

  it('a top-up already paid for survives the licence year being moved', async () => {
    const id = await municipality('posun', { importAiEnabled: true, scrapingPackage: 's' })
    await buy(id, { service: 'scraping', kind: 'runs_topup' })
    const { topupUsd } = await aiCreditOf(payload, id, new Date())
    expect(topupUsd).toBeGreaterThan(0)
    await setObec(id, { licencePeriodStart: new Date(Date.now() - 40 * 86_400_000).toISOString(), licencePeriodEnd: null })
    expect((await aiCreditOf(payload, id, new Date())).topupUsd).toBeCloseTo(topupUsd)
    // The next licence year, once paid, starts without it — nothing carries over.
    await setObec(id, { licencePaidUntil: new Date(Date.now() + 800 * 86_400_000).toISOString() })
    expect((await aiCreditOf(payload, id, new Date(Date.now() + 400 * 86_400_000))).topupUsd).toBe(0)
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
    // The reads of this year (two, both the obec's) and their share of the credit.
    expect(usage.totals.aiRuns).toBe(2)
    const { totalUsd } = await aiCreditOf(payload, obec, new Date())
    expect(usage.totals.aiCredit).toBeCloseTo(100 / totalUsd, 1)
    expect(usage.rows.find((r) => r.kind === 'obec')!.aiCredit).toBe(usage.totals.aiCredit)
    expect(cafeRow.aiCredit).toBe(0)
    expect(usage.quotas).toMatchObject({ sms: 3_600 })
    expect(usage.forecast.aiCredit).toMatchObject({ quota: 100, used: usage.totals.aiCredit })
    // Dollars stay with the platform.
    expect(JSON.stringify(usage)).not.toMatch(/usd|cost/i)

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
    expect((await previous.json()).totals).toMatchObject({ smsParts: 0, aiRuns: 0, aiCredit: 0, emails: 0 })
    expect((await get(organizer, '?format=csv')).status).toBe(403)
  })
})
