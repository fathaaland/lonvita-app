// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { creditUsdForPrice, DEFAULT_CATALOG } from '@/lib/billing/catalog'
import { creditCatalogFor } from '@/lib/billing/credit-basis'
import { LICENCE_GRACE_DAYS, PAYMENT_DEMAND_DAYS, licenceSuspendAt } from '@/lib/billing/status'
import { parseCoordinates } from '@/lib/geo/distance'

const DAY = 86_400_000

describe('Contract terms that need no database', () => {
  it('the AI credit of a licence year holds when the rate or the prices change; the next year takes the new ones', () => {
    const C = DEFAULT_CATALOG
    const price = C.scrapingPackages.m.yearlyPriceCzk
    const stored = {
      '2027-01-01': {
        usdCzkRate: C.usdCzkRate,
        scrapingAiSharePercent: C.scrapingAiSharePercent,
        pricesCzk: { s: C.scrapingPackages.s.yearlyPriceCzk, m: price, l: C.scrapingPackages.l.yearlyPriceCzk },
      },
    }
    const changed = { ...C, usdCzkRate: C.usdCzkRate * 2 }
    const before = creditUsdForPrice(C, price)
    expect(creditUsdForPrice(creditCatalogFor(changed, stored, '2027-01-01'), price)).toBeCloseTo(before)
    expect(creditUsdForPrice(creditCatalogFor(changed, stored, '2028-01-01'), price)).toBeLessThan(before)
    // Anything malformed counts as not fixed yet.
    expect(creditCatalogFor(changed, { '2027-01-01': { usdCzkRate: 1 } }, '2027-01-01')).toBe(changed)
  })

  it('a licence is suspended only 60 days after it ended and 15 full days after a written demand', () => {
    const paidUntil = '2027-01-01T00:00:00.000Z'
    const at = (days: number) => new Date(Date.parse(paidUntil) + days * DAY)
    expect(licenceSuspendAt(paidUntil, null)).toBeNull()
    expect(licenceSuspendAt(paidUntil, at(-5).toISOString())).toBeNull()
    expect(licenceSuspendAt(paidUntil, at(10).toISOString())).toEqual(at(LICENCE_GRACE_DAYS))
    expect(licenceSuspendAt(paidUntil, at(70).toISOString())).toEqual(at(70 + PAYMENT_DEMAND_DAYS + 1))
  })

  it('reads the RÚIAN point as people paste it — and nothing outside Czechia', () => {
    expect(parseCoordinates('49.5625, 15.9392')).toEqual({ lat: 49.5625, lng: 15.9392 })
    expect(parseCoordinates('49,5625, 15,9392')).toEqual({ lat: 49.5625, lng: 15.9392 })
    expect(parseCoordinates('15.9392, 49.5625')).toBeNull()
    expect(parseCoordinates('15.9392')).toBeNull()
  })
})
