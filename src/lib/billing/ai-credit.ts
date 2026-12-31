import { sql } from '@payloadcms/db-postgres'
import type { Payload, PayloadRequest } from 'payload'

import { getMunicipalityAdminUserIds, sendNotificationToMany } from '@/collections/shared/notify'
import { emailDate } from '@/lib/email/event'
import { composeEmail } from '@/lib/email/layout'

import { creditCatalogFor } from './credit-basis'
import { creditUsdForPrice, getBillingCatalog, isPackageKey, type BillingCatalog, type PackageKey } from './catalog'
import { licencePeriodOf, type LicencePeriod } from './period'
import { servicesHeld } from './status'

/**
 * The AI credit an obec's scraping package gives it a licence year: a share of the package's price
 * (BillingSettings.scrapingAiSharePercent) in USD — by the rate and prices its licence year began with
 * (credit-basis) — or the platform's own amount for the obec, plus the
 * top-ups it bought this year (package-orders). Every AI call made for the obec or its organizers takes
 * its real cost off it — the usage-events ledger, priced when the call was made (lib/providers/usage-pricing),
 * so a cheaper model or price makes the credit last longer. All obce share one API key: what is whose is
 * decided by the ledger's municipality, never by the key.
 *
 * Once it's used up the AI is no longer asked (lib/import/usage aiRefusalFor) — the import goes on with
 * what needs no AI — until the next licence year, a bigger package or a top-up. Checked when a run
 * starts: a run under way is finished, so the last one may go a few cents over, never more than one run's
 * token cap allows.
 *
 * The dollars are the platform's internal matter: an obec is only ever shown the share used, in percent.
 */
export type AiCredit = {
  enabled: boolean
  suspended: boolean
  package: PackageKey
  /** The package's credit (or the platform's amount for the obec). */
  baseUsd: number
  /** What the confirmed top-ups of this licence year add. */
  topupUsd: number
  /** baseUsd + topupUsd. */
  totalUsd: number
  usedUsd: number
  remainingUsd: number
  period: LicencePeriod
}

type CreditFields = {
  importAiEnabled?: boolean | null
  billingStatus?: string | null
  scrapingPackage?: string | null
  scrapingCreditUsdOverride?: number | null
  scrapingRunsAlertState?: string | null
  aiCreditBasis?: unknown
  licencePeriodStart?: string | null
  licencePeriodEnd?: string | null
  licencePaidUntil?: string | null
}

const findCreditFields = (payload: Payload, municipalityId: number, req?: PayloadRequest): Promise<CreditFields> =>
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
      scrapingCreditUsdOverride: true,
      scrapingRunsAlertState: true,
      aiCreditBasis: true,
      licencePeriodStart: true,
      licencePeriodEnd: true,
      licencePaidUntil: true,
    },
  }) as Promise<CreditFields>

/** What the AI calls made for the obec within [from, to) cost — all of them, a cut-off answer too: we paid for it. */
async function aiSpentUsd(payload: Payload, municipalityId: number, from: Date, to: Date): Promise<number> {
  const { rows } = await payload.db.drizzle.execute<{ cost: string | null }>(sql`
    SELECT COALESCE(SUM(cost_usd), 0) AS cost
    FROM usage_events
    WHERE municipality_id = ${municipalityId}
      AND created_at >= ${from.toISOString()}
      AND created_at < ${to.toISOString()}
  `)
  return Number(rows[0]?.cost ?? 0)
}

/** The credit the obec's top-ups confirmed within [from, to) add — by the date, as the spending is
 * counted, so moving the licence year's start in the panel never loses a credit already paid for. */
async function topupUsdOf(
  payload: Payload,
  municipalityId: number,
  from: Date,
  to: Date,
  catalog: BillingCatalog,
): Promise<number> {
  const { docs } = await payload.find({
    collection: 'package-orders',
    where: {
      and: [
        { municipality: { equals: municipalityId } },
        { kind: { equals: 'runs_topup' } },
        { status: { equals: 'confirmed' } },
        { decidedAt: { greater_than_equal: from.toISOString() } },
        { decidedAt: { less_than: to.toISOString() } },
      ],
    },
    select: { creditUsd: true, priceCzk: true },
    depth: 0,
    pagination: false,
    overrideAccess: true,
  })
  // One from before the credit was kept on the order — worth what its price buys.
  return docs.reduce((sum, d) => sum + (d.creditUsd ?? creditUsdForPrice(catalog, d.priceCzk)), 0)
}

/** The credit of one licence year [start, end) of the obec: the package's (or its own) and the top-ups. */
export async function creditTotalsOf(
  payload: Payload,
  municipalityId: number,
  { start, end, key }: { start: Date; end: Date; key: string },
  fields: Pick<CreditFields, 'scrapingPackage' | 'scrapingCreditUsdOverride' | 'aiCreditBasis'>,
  currentCatalog: BillingCatalog,
): Promise<{ baseUsd: number; topupUsd: number; totalUsd: number }> {
  const catalog = creditCatalogFor(currentCatalog, fields.aiCreditBasis, key)
  const pkg = isPackageKey(fields.scrapingPackage) ? fields.scrapingPackage : 's'
  const baseUsd = fields.scrapingCreditUsdOverride ?? creditUsdForPrice(catalog, catalog.scrapingPackages[pkg].yearlyPriceCzk)
  const topupUsd = await topupUsdOf(payload, municipalityId, start, end, catalog)
  return { baseUsd, topupUsd, totalUsd: baseUsd + topupUsd }
}

export async function aiCreditOf(
  payload: Payload,
  municipalityId: number,
  now: Date,
  { catalog, fields }: { catalog?: BillingCatalog; fields?: CreditFields } = {},
): Promise<AiCredit> {
  const f = fields ?? (await findCreditFields(payload, municipalityId))
  const c = catalog ?? (await getBillingCatalog(payload))
  const period = licencePeriodOf(f, now)
  const [usedUsd, totals] = await Promise.all([
    aiSpentUsd(payload, municipalityId, period.start, period.end),
    creditTotalsOf(payload, municipalityId, period, f, c),
  ])
  return {
    enabled: f.importAiEnabled === true,
    suspended: servicesHeld(f.billingStatus),
    package: isPackageKey(f.scrapingPackage) ? f.scrapingPackage : 's',
    ...totals,
    usedUsd,
    remainingUsd: Math.max(0, totals.totalUsd - usedUsd),
    period,
  }
}

/** `usd` as a share of the credit, in % to two decimals — the only form of it an obec sees. */
export const creditPercent = (usd: number, totalUsd: number): number =>
  totalUsd > 0 ? Math.round((usd / totalUsd) * 10_000) / 100 : usd > 0 ? 100 : 0

/** What the admins read at 80 and 100 % of the credit. */
export function aiCreditAlertMessage(level: 80 | 100): { title: string; message: string } {
  if (level === 100) {
    return {
      title: 'Načítání akcí: roční kredit na AI je vyčerpaný',
      message:
        'Obec a její pořadatelé vyčerpali celý kredit na AI pro tento licenční rok. ' +
        'Kalendáře iCal a strukturovaná data se načítají dál, weby a vložené programy už ne. ' +
        'Kredit navíc nebo vyšší balíček objednáte v Nastavení → Služby a náklady.',
    }
  }
  return {
    title: 'Načítání akcí: vyčerpáno 80 % ročního kreditu na AI',
    message:
      'Obec a její pořadatelé vyčerpali 80 % kreditu na AI pro tento licenční rok. ' +
      'Pokud zbytek nebude stačit, objednáte další v Nastavení → Služby a náklady.',
  }
}

/**
 * After every import run that used the AI: at 80 % and 100 % of the year's credit the obec's admins are
 * told — once per level and licence year (Municipalities.scrapingRunsAlertState). A top-up or a bigger
 * package raises the credit, so the levels may be reached again within the same year; the state keeps
 * the credit they were sent at. Never throws.
 */
export async function checkAiCreditAlerts(payload: Payload, municipalityId: number, now: Date): Promise<void> {
  try {
    const fields = await findCreditFields(payload, municipalityId)
    const credit = await aiCreditOf(payload, municipalityId, now, { fields })
    if (!credit.enabled || credit.totalUsd <= 0) return
    const percent = (credit.usedUsd / credit.totalUsd) * 100
    const level = percent >= 100 ? 100 : percent >= 80 ? 80 : null
    if (!level) return

    // "usd" — a state from when the package was counted in reads says nothing about the credit.
    const total = credit.totalUsd.toFixed(2)
    const [sentPeriod, sentLevel, sentTotal, unit] = (fields.scrapingRunsAlertState ?? '').split('|')
    if (unit === 'usd' && sentPeriod === credit.period.key && Number(sentTotal) >= Number(total) && Number(sentLevel) >= level)
      return

    await payload.update({
      collection: 'municipalities',
      id: municipalityId,
      data: { scrapingRunsAlertState: `${credit.period.key}|${level}|${total}|usd` },
      overrideAccess: true,
    })

    const adminIds = await getMunicipalityAdminUserIds(payload, municipalityId)
    const { title, message } = aiCreditAlertMessage(level)
    const periodEnd = emailDate(new Date(credit.period.paidEnd.getTime() - 1).toISOString())
    await sendNotificationToMany(payload, adminIds, {
      category: 'obec_billing',
      title,
      message,
      link: '/admin-obce?tab=settings',
      email: composeEmail(`Lonvita: ${title}`, {
        preheader: level === 100 ? 'Kredit na AI je vyčerpaný.' : 'Vyčerpáno 80 % kreditu na AI.',
        blocks: [
          `${message.charAt(0).toLowerCase()}${message.slice(1)} Licenční rok končí ${periodEnd}.`,
          { button: ['Zobrazit čerpání', '/admin-obce?tab=settings'] },
        ],
      }),
    })
  } catch (error) {
    payload.logger.error({ err: error, municipalityId }, 'AI credit alert check failed')
  }
}
