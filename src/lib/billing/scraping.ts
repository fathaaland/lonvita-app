import type { Payload, PayloadRequest } from 'payload'

import { getBillingCatalog, isPackageKey, type BillingCatalog, type PackageKey } from './catalog'
import { servicesHeld } from './status'
import { allForReq } from '@/lib/db-parallel'

/**
 * The obec's scraping add-on (Balíčky služeb: "Doplněk scraping") — whether it has it,
 * and the technical cap on one run's input tokens (never billed; the superadmin can set another for the
 * obec alone). It and its organizers may keep any number of sources: what limits them is the package's
 * AI credit (lib/billing/ai-credit).
 */
export type ScrapingLimits = {
  enabled: boolean
  suspended: boolean
  package: PackageKey
  maxInputTokensPerRun: number
}

export async function scrapingLimitsOf(
  payload: Payload,
  municipalityId: number,
  { catalog, req }: { catalog?: BillingCatalog; req?: PayloadRequest } = {},
): Promise<ScrapingLimits> {
  const [m, c] = await allForReq(req, [
    () =>
      payload.findByID({
        collection: 'municipalities',
        id: municipalityId,
        depth: 0,
        overrideAccess: true,
        req,
        select: {
          importAiEnabled: true,
          billingStatus: true,
          scrapingPackage: true,
          scrapingMaxInputTokensOverride: true,
        },
      }),
    () => catalog ?? getBillingCatalog(payload, req),
  ])
  const pkg = isPackageKey(m.scrapingPackage) ? m.scrapingPackage : 's'
  return {
    enabled: m.importAiEnabled === true,
    suspended: servicesHeld(m.billingStatus),
    package: pkg,
    maxInputTokensPerRun: m.scrapingMaxInputTokensOverride ?? c.maxInputTokensPerRun,
  }
}

/** Why the obec may not add a source — or null when it may. */
export function sourceRefusal(limits: ScrapingLimits): string | null {
  if (limits.suspended) return 'Služby obce jsou pozastavené — zdroje akcí teď přidávat nejde.'
  if (!limits.enabled) return 'Obec nemá objednaný import akcí z webu. Zapne ho na požádání provozovatel Lonvity.'
  return null
}
