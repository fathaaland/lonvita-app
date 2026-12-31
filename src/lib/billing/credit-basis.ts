import type { Payload } from 'payload'

import { logger, serializeError } from '@/lib/logger'

import { getBillingCatalog, PACKAGE_KEYS, type BillingCatalog, type PackageKey } from './catalog'
import { licencePeriodOf } from './period'

/**
 * What an obec's AI credit is counted by within one licence year — the exchange rate, the share of the
 * package's price and the packages' prices, kept as they were when the year began
 * (Municipalities.aiCreditBasis, by LicencePeriod.key). The platform changing its price list or the rate
 * mid-year must not move a credit the obec already has; the new numbers count from its next year.
 */
export type CreditBasis = {
  usdCzkRate: number
  scrapingAiSharePercent: number
  pricesCzk: Record<PackageKey, number>
}

type StoredBases = Record<string, CreditBasis>

const isBasis = (value: unknown): value is CreditBasis => {
  const b = value as CreditBasis | null
  return (
    typeof b === 'object' &&
    b !== null &&
    typeof b.usdCzkRate === 'number' &&
    typeof b.scrapingAiSharePercent === 'number' &&
    PACKAGE_KEYS.every((k) => typeof b.pricesCzk?.[k] === 'number')
  )
}

const basesOf = (stored: unknown): Record<string, unknown> =>
  typeof stored === 'object' && stored !== null && !Array.isArray(stored) ? (stored as Record<string, unknown>) : {}

/** The price list as the obec's credit of the licence year `periodKey` counts it — today's until the
 * billing job has fixed the year. */
export function creditCatalogFor(catalog: BillingCatalog, stored: unknown, periodKey: string): BillingCatalog {
  const basis = basesOf(stored)[periodKey]
  if (!isBasis(basis)) return catalog
  const scrapingPackages = { ...catalog.scrapingPackages }
  for (const k of PACKAGE_KEYS) scrapingPackages[k] = { ...scrapingPackages[k], yearlyPriceCzk: basis.pricesCzk[k] }
  return {
    ...catalog,
    usdCzkRate: basis.usdCzkRate,
    scrapingAiSharePercent: basis.scrapingAiSharePercent,
    scrapingPackages,
  }
}

/** Daily (worker billing-status): every obec whose licence year has no basis yet gets today's. */
export async function fixCreditBases(payload: Payload, now: Date = new Date()): Promise<{ fixed: number; failed: number }> {
  const result = { fixed: 0, failed: 0 }
  const catalog = await getBillingCatalog(payload)
  const today: CreditBasis = {
    usdCzkRate: catalog.usdCzkRate,
    scrapingAiSharePercent: catalog.scrapingAiSharePercent,
    pricesCzk: Object.fromEntries(PACKAGE_KEYS.map((k) => [k, catalog.scrapingPackages[k].yearlyPriceCzk])) as Record<
      PackageKey,
      number
    >,
  }
  const obce = await payload.find({
    collection: 'municipalities',
    where: { billingStatus: { not_equals: 'terminated' } },
    select: { licencePeriodStart: true, licencePeriodEnd: true, licencePaidUntil: true, aiCreditBasis: true },
    depth: 0,
    pagination: false,
    overrideAccess: true,
  })
  for (const m of obce.docs) {
    try {
      const bases = basesOf(m.aiCreditBasis)
      const { key } = licencePeriodOf(m, now)
      if (isBasis(bases[key])) continue
      const next = { ...bases, [key]: today } as StoredBases
      await payload.update({ collection: 'municipalities', id: m.id, data: { aiCreditBasis: next }, overrideAccess: true })
      result.fixed++
    } catch (error) {
      result.failed++
      logger.error('AI credit basis could not be fixed', {
        event: 'billing.credit_basis_failed',
        municipalityId: m.id,
        ...serializeError(error),
      })
    }
  }
  return result
}
