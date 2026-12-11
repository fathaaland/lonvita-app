import { commitTransaction, createLocalReq, initTransaction, killTransaction, type Payload } from 'payload'

import { recordAuditLog, type AuditSource } from '@/collections/shared/auditLog'
import { getMunicipalityAdminUserIds, getPlatformDeciders, sendNotificationToMany } from '@/collections/shared/notify'
import { lockRow } from '@/lib/db-lock'
import { relationNumber } from '@/lib/relations'

import { getBillingCatalog, isPackageKey, PACKAGE_KEYS, PACKAGE_LABELS, type BillingCatalog, type PackageKey } from './catalog'
import { licencePeriodOf } from './period'
import { isReadOnly, servicesHeld } from './status'

/**
 * Buying more within the licence year. The obec's admin asks (an organizer only sees "ask your obec");
 * the platform confirms — that applies it at once, before the invoice is paid (an obec pays within its
 * invoice's due date; an unpaid one is suspended as any other, lib/billing/status) — or rejects it.
 *
 * - A bigger package (`upgrade`), SMS or scraping: the difference of the two yearly prices, the bigger
 *   package's quota for the whole licence year. Not prorated: the quota is yearly, so an obec that used
 *   up S in five months gets the whole of M. The obec then keeps the bigger package into the next year
 *   unless the platform changes it.
 * - More reads (`runs_topup`, scraping only): BillingSettings.scrapingRunsTopup, for this licence year
 *   alone — like the quota itself, nothing carries over.
 *
 * No SMS top-up: past its quota an obec's cancellation SMS are billed as overage (lib/billing/sms).
 */

export type OrderService = 'sms' | 'scraping'
export type OrderKind = 'upgrade' | 'runs_topup'

export type OrderOffer = {
  service: OrderService
  kind: OrderKind
  toPackage: PackageKey | null
  /** Reads it adds (a top-up), or the bigger package's quota (SMS) / reads (scraping) for the year. */
  adds: number
  priceCzk: number
  label: string
}

export class PackageOrderError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
    this.name = 'PackageOrderError'
  }
}

type ObecPackages = {
  smsEnabled?: boolean | null
  smsPackage?: string | null
  importAiEnabled?: boolean | null
  scrapingPackage?: string | null
  billingStatus?: string | null
}

const pkgOf = (value: unknown): PackageKey => (isPackageKey(value) ? value : 's')
const bigger = (from: PackageKey): PackageKey[] => PACKAGE_KEYS.slice(PACKAGE_KEYS.indexOf(from) + 1)

/** What the obec may order now — nothing for a service it doesn't have, nor while suspended. */
export function orderOffersFor(obec: ObecPackages, catalog: BillingCatalog): OrderOffer[] {
  if (servicesHeld(obec.billingStatus)) return []
  const offers: OrderOffer[] = []
  if (obec.smsEnabled) {
    const from = pkgOf(obec.smsPackage)
    for (const to of bigger(from)) {
      offers.push({
        service: 'sms',
        kind: 'upgrade',
        toPackage: to,
        adds: catalog.smsPackages[to].quota,
        priceCzk: catalog.smsPackages[to].yearlyPriceCzk - catalog.smsPackages[from].yearlyPriceCzk,
        label: `SMS balíček ${PACKAGE_LABELS[to]} (${catalog.smsPackages[to].quota.toLocaleString('cs-CZ')} SMS za rok)`,
      })
    }
  }
  if (obec.importAiEnabled) {
    const from = pkgOf(obec.scrapingPackage)
    for (const to of bigger(from)) {
      const p = catalog.scrapingPackages[to]
      offers.push({
        service: 'scraping',
        kind: 'upgrade',
        toPackage: to,
        adds: p.runsPerYear,
        priceCzk: p.yearlyPriceCzk - catalog.scrapingPackages[from].yearlyPriceCzk,
        label: `Načítání akcí ${PACKAGE_LABELS[to]} (${p.maxSources} zdrojů, ${p.runsPerYear.toLocaleString('cs-CZ')} načtení za rok)`,
      })
    }
    const topup = catalog.scrapingRunsTopup
    if (topup.runs > 0) {
      offers.push({
        service: 'scraping',
        kind: 'runs_topup',
        toPackage: null,
        adds: topup.runs,
        priceCzk: topup.priceCzk,
        label: `${topup.runs.toLocaleString('cs-CZ')} načtení navíc do konce licenčního roku`,
      })
    }
  }
  return offers
}

const describe = (o: { service: string; kind: string; toPackage?: string | null; runs?: number | null }) =>
  o.kind === 'runs_topup'
    ? `${(o.runs ?? 0).toLocaleString('cs-CZ')} načtení navíc`
    : `${o.service === 'sms' ? 'SMS' : 'načítání akcí'} — balíček ${isPackageKey(o.toPackage) ? PACKAGE_LABELS[o.toPackage] : '?'}`

const czk = (n: number) => `${n.toLocaleString('cs-CZ')} Kč bez DPH`

const OBEC_SELECT = {
  name: true,
  smsEnabled: true,
  smsPackage: true,
  importAiEnabled: true,
  scrapingPackage: true,
  billingStatus: true,
  licencePeriodStart: true,
  licencePeriodEnd: true,
  licencePaidUntil: true,
} as const

/** The obec's admin asks for one of its offers. One open request per service and kind at a time. */
export async function requestPackageOrder(
  payload: Payload,
  {
    municipalityId,
    userId,
    service,
    kind,
    toPackage,
    source,
  }: {
    municipalityId: number
    userId: number
    service: OrderService
    kind: OrderKind
    toPackage?: PackageKey | null
    source?: AuditSource
  },
  now = new Date(),
) {
  const obec = await payload.findByID({
    collection: 'municipalities',
    id: municipalityId,
    depth: 0,
    overrideAccess: true,
    select: OBEC_SELECT,
  })
  if (isReadOnly(obec.billingStatus) || servicesHeld(obec.billingStatus)) {
    throw new PackageOrderError(
      'Služby obce jsou pozastavené — objednat teď nic nejde. Obraťte se na provozovatele Lonvity.',
      403,
    )
  }
  const catalog = await getBillingCatalog(payload)
  const offer = orderOffersFor(obec, catalog).find(
    (o) => o.service === service && o.kind === kind && (kind === 'runs_topup' || o.toPackage === toPackage),
  )
  if (!offer) throw new PackageOrderError('Tuhle objednávku teď obec udělat nemůže.', 400)

  const open = await payload.count({
    collection: 'package-orders',
    where: {
      and: [
        { municipality: { equals: municipalityId } },
        { service: { equals: service } },
        { kind: { equals: kind } },
        { status: { equals: 'requested' } },
      ],
    },
    overrideAccess: true,
  })
  if (open.totalDocs > 0) {
    throw new PackageOrderError('Stejná objednávka už čeká na potvrzení provozovatelem.', 409)
  }

  const period = licencePeriodOf(obec, now)
  const order = await payload.create({
    collection: 'package-orders',
    data: {
      municipality: municipalityId,
      service,
      kind,
      fromPackage: kind === 'upgrade' ? pkgOf(service === 'sms' ? obec.smsPackage : obec.scrapingPackage) : null,
      toPackage: offer.toPackage,
      runs: kind === 'runs_topup' ? offer.adds : null,
      priceCzk: offer.priceCzk,
      periodKey: period.key,
      status: 'requested',
      requestedBy: userId,
    },
    overrideAccess: true,
  })
  await recordAuditLog(payload, {
    action: 'package-order.request',
    actor: userId,
    targetCollection: 'package-orders',
    targetId: order.id,
    municipality: municipalityId,
    metadata: { service, kind, toPackage: offer.toPackage, runs: order.runs, priceCzk: offer.priceCzk },
    source,
  })
  const { userIds } = await getPlatformDeciders(payload)
  await sendNotificationToMany(payload, userIds, {
    category: 'obec_billing',
    title: 'Objednávka balíčku čeká na potvrzení',
    message: `Obec ${obec.name} objednává ${describe(order)} za ${czk(offer.priceCzk)}. Po potvrzení se navýšení projeví hned; vystavte fakturu.`,
    link: `/superadmin/obce/${municipalityId}`,
  })
  return order
}

/** The obec's admin takes back a request nobody decided yet. */
export async function cancelPackageOrder(
  payload: Payload,
  { orderId, municipalityId, userId, source }: { orderId: number; municipalityId: number; userId: number; source?: AuditSource },
) {
  const order = await payload
    .findByID({ collection: 'package-orders', id: orderId, depth: 0, overrideAccess: true })
    .catch(() => null)
  if (!order || relationNumber(order.municipality) !== municipalityId) throw new PackageOrderError('Objednávka neexistuje.', 404)
  if (order.status !== 'requested') throw new PackageOrderError('Objednávka už byla vyřízená.', 409)
  const updated = await payload.update({
    collection: 'package-orders',
    id: orderId,
    data: { status: 'cancelled', decidedBy: userId, decidedAt: new Date().toISOString() },
    overrideAccess: true,
  })
  await recordAuditLog(payload, {
    action: 'package-order.cancel',
    actor: userId,
    targetCollection: 'package-orders',
    targetId: orderId,
    municipality: municipalityId,
    source,
  })
  return updated
}

/**
 * The platform confirms (applies it) or rejects a request — under the order's and the obec's row lock,
 * so a double click applies nothing twice, and an upgrade whose package changed meanwhile (the platform
 * set it by hand) is refused rather than applied over it.
 */
export async function decidePackageOrder(
  payload: Payload,
  {
    orderId,
    userId,
    decision,
    note,
    source,
  }: { orderId: number; userId: number; decision: 'confirm' | 'reject'; note?: string | null; source?: AuditSource },
  now = new Date(),
) {
  const req = await createLocalReq({}, payload)
  const shouldCommit = await initTransaction(req)
  let result
  try {
    await lockRow(req, 'package_orders', orderId)
    const order = await payload
      .findByID({ collection: 'package-orders', id: orderId, depth: 0, overrideAccess: true, req })
      .catch(() => null)
    if (!order) throw new PackageOrderError('Objednávka neexistuje.', 404)
    if (order.status !== 'requested') throw new PackageOrderError('Objednávka už byla vyřízená.', 409)
    const municipalityId = relationNumber(order.municipality)
    if (municipalityId === null) throw new PackageOrderError('Obec objednávky už neexistuje.', 409)
    await lockRow(req, 'municipalities', municipalityId)

    if (decision === 'confirm') {
      const obec = await payload.findByID({
        collection: 'municipalities',
        id: municipalityId,
        depth: 0,
        overrideAccess: true,
        req,
        select: OBEC_SELECT,
      })
      // A top-up counts in the licence year it was asked in — one asked last year isn't this year's.
      if (licencePeriodOf(obec, now).key !== order.periodKey) {
        throw new PackageOrderError('Objednávka je z minulého licenčního roku — zamítněte ji a nechte obec objednat znovu.', 409)
      }
      if (order.kind === 'upgrade') {
        const field = order.service === 'sms' ? 'smsPackage' : 'scrapingPackage'
        if (pkgOf(obec[field]) !== order.fromPackage) {
          throw new PackageOrderError('Balíček obce se mezitím změnil — zamítněte objednávku a nechte obec objednat znovu.', 409)
        }
        await payload.update({
          collection: 'municipalities',
          id: municipalityId,
          data: { [field]: order.toPackage },
          overrideAccess: true,
          req,
        })
      }
    }
    result = await payload.update({
      collection: 'package-orders',
      id: orderId,
      data: {
        status: decision === 'confirm' ? 'confirmed' : 'rejected',
        decidedBy: userId,
        decidedAt: now.toISOString(),
        decisionNote: note?.trim() || null,
      },
      overrideAccess: true,
      req,
    })
    await recordAuditLog(
      payload,
      {
        action: decision === 'confirm' ? 'package-order.confirm' : 'package-order.reject',
        actor: userId,
        targetCollection: 'package-orders',
        targetId: orderId,
        municipality: municipalityId,
        metadata: {
          service: order.service,
          kind: order.kind,
          fromPackage: order.fromPackage,
          toPackage: order.toPackage,
          runs: order.runs,
          priceCzk: order.priceCzk,
        },
        source,
      },
      { req },
    )
    if (shouldCommit) await commitTransaction(req)
  } catch (error) {
    if (shouldCommit) await killTransaction(req)
    throw error
  }

  const municipalityId = relationNumber(result.municipality)!
  const adminIds = await getMunicipalityAdminUserIds(payload, municipalityId)
  await sendNotificationToMany(payload, adminIds, {
    category: 'obec_billing',
    title: decision === 'confirm' ? 'Objednávka balíčku potvrzena' : 'Objednávka balíčku zamítnuta',
    message:
      decision === 'confirm'
        ? `Provozovatel Lonvity potvrdil objednávku: ${describe(result)}. Navýšení platí hned, fakturu (${czk(result.priceCzk)}) pošleme zvlášť.`
        : `Provozovatel Lonvity objednávku ${describe(result)} zamítl${result.decisionNote ? `: ${result.decisionNote}` : '.'}`,
    link: '/admin-obce?tab=settings',
  })
  return result
}

/** The obec's orders, newest first — for its admins and the platform. */
export async function listPackageOrders(payload: Payload, municipalityId: number) {
  const { docs } = await payload.find({
    collection: 'package-orders',
    where: { municipality: { equals: municipalityId } },
    sort: '-createdAt',
    limit: 50,
    depth: 0,
    overrideAccess: true,
  })
  return docs.map((o) => ({
    id: o.id,
    service: o.service,
    kind: o.kind,
    fromPackage: o.fromPackage ?? null,
    toPackage: o.toPackage ?? null,
    runs: o.runs ?? null,
    priceCzk: o.priceCzk,
    periodKey: o.periodKey,
    status: o.status,
    createdAt: o.createdAt,
    decidedAt: o.decidedAt ?? null,
    decisionNote: o.decisionNote ?? null,
    label: describe(o),
  }))
}

export type PackageOrderView = Awaited<ReturnType<typeof listPackageOrders>>[number]
