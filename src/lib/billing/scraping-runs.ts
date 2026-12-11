import { sql } from '@payloadcms/db-postgres'
import type { Payload, PayloadRequest } from 'payload'

import { getMunicipalityAdminUserIds, sendNotificationToMany } from '@/collections/shared/notify'
import { emailDate } from '@/lib/email/event'
import { composeEmail } from '@/lib/email/layout'

import { getBillingCatalog, isPackageKey, type BillingCatalog, type PackageKey } from './catalog'
import { licencePeriodOf, type LicencePeriod } from './period'
import { servicesHeld } from './status'

/**
 * The reads with the AI an obec's scraping package gives it a licence year (ScrapingPackage.runsPerYear,
 * or the platform's own number for it) plus the top-ups it bought this year (package-orders). A read is
 * one import run — a source read, a pasted program, an uploaded file — in which the AI answered at least
 * once: a read of an iCal or schema.org calendar alone needs no AI and is free; a run that failed
 * before the AI answered (the page down, our own outage) is not counted. The obec's organizers draw on
 * the same reads. Once they are used up the AI is no longer asked (lib/import/usage aiRefusalFor) — the
 * import goes on with what needs no AI — until the next licence year or a bigger package.
 *
 * Checked when a run starts, not under a lock: two runs started at once at the very end of the quota
 * may both go through — a read or two over, never more.
 */
export type ScrapingRunsUsage = {
  enabled: boolean
  suspended: boolean
  package: PackageKey
  /** The package's reads (or the platform's number for the obec). */
  baseQuota: number
  /** Reads the confirmed top-ups of this licence year add. */
  topupRuns: number
  /** baseQuota + topupRuns. */
  quota: number
  used: number
  remaining: number
  period: LicencePeriod
}

type RunsFields = {
  importAiEnabled?: boolean | null
  billingStatus?: string | null
  scrapingPackage?: string | null
  scrapingRunsOverride?: number | null
  scrapingRunsAlertState?: string | null
  licencePeriodStart?: string | null
  licencePeriodEnd?: string | null
  licencePaidUntil?: string | null
}

const findRunsFields = (payload: Payload, municipalityId: number, req?: PayloadRequest): Promise<RunsFields> =>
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
      scrapingRunsOverride: true,
      scrapingRunsAlertState: true,
      licencePeriodStart: true,
      licencePeriodEnd: true,
      licencePaidUntil: true,
    },
  }) as Promise<RunsFields>

/** Import runs of the obec within [from, to) in which the AI answered at least once. Finding the page
 * with events when a source is added (lib/import/discover) is never a read, run or not. */
export async function countScrapingRuns(payload: Payload, municipalityId: number, from: Date, to: Date): Promise<number> {
  const { rows } = await payload.db.drizzle.execute<{ runs: string }>(sql`
    SELECT COUNT(DISTINCT import_run_id) AS runs
    FROM usage_events
    WHERE municipality_id = ${municipalityId}
      AND import_run_id IS NOT NULL
      AND status = 'success'
      AND operation_type <> 'event_import_discovery'
      AND created_at >= ${from.toISOString()}
      AND created_at < ${to.toISOString()}
  `)
  return Number(rows[0]?.runs ?? 0)
}

/** Reads the obec's confirmed top-ups add in the licence year `periodKey`. */
export async function topupRunsOf(payload: Payload, municipalityId: number, periodKey: string): Promise<number> {
  const { docs } = await payload.find({
    collection: 'package-orders',
    where: {
      and: [
        { municipality: { equals: municipalityId } },
        { kind: { equals: 'runs_topup' } },
        { status: { equals: 'confirmed' } },
        { periodKey: { equals: periodKey } },
      ],
    },
    select: { runs: true },
    depth: 0,
    pagination: false,
    overrideAccess: true,
  })
  return docs.reduce((sum, d) => sum + (d.runs ?? 0), 0)
}

export async function scrapingRunsUsageOf(
  payload: Payload,
  municipalityId: number,
  now: Date,
  { catalog, fields }: { catalog?: BillingCatalog; fields?: RunsFields } = {},
): Promise<ScrapingRunsUsage> {
  const f = fields ?? (await findRunsFields(payload, municipalityId))
  const c = catalog ?? (await getBillingCatalog(payload))
  const period = licencePeriodOf(f, now)
  const pkg = isPackageKey(f.scrapingPackage) ? f.scrapingPackage : 's'
  const [used, topupRuns] = await Promise.all([
    countScrapingRuns(payload, municipalityId, period.start, period.end),
    topupRunsOf(payload, municipalityId, period.key),
  ])
  const baseQuota = f.scrapingRunsOverride ?? c.scrapingPackages[pkg].runsPerYear
  const quota = baseQuota + topupRuns
  return {
    enabled: f.importAiEnabled === true,
    suspended: servicesHeld(f.billingStatus),
    package: pkg,
    baseQuota,
    topupRuns,
    quota,
    used,
    remaining: Math.max(0, quota - used),
    period,
  }
}

const runsCount = (n: number) => `${n.toLocaleString('cs-CZ')} načtení`

/** What the admins read at 80 and 100 % of the reads. */
export function scrapingRunsAlertMessage(level: 80 | 100, usage: ScrapingRunsUsage): { title: string; message: string } {
  const used = `${runsCount(usage.used)} z ${runsCount(usage.quota)}`
  if (level === 100) {
    return {
      title: 'Načítání akcí: roční objem je vyčerpaný',
      message:
        `Obec a její pořadatelé využili všechna načtení akcí pomocí AI na tento licenční rok (${used}). ` +
        'Kalendáře iCal a strukturovaná data se načítají dál, weby a vložené programy už ne. ' +
        'Načtení navíc nebo vyšší balíček objednáte v Nastavení → Služby a náklady.',
    }
  }
  return {
    title: 'Načítání akcí: vyčerpáno 80 % ročního objemu',
    message:
      `Obec a její pořadatelé využili ${level} % načtení akcí pomocí AI na tento licenční rok (${used}), ` +
      `zbývá ${runsCount(usage.remaining)}. Pokud nebudou stačit, objednáte další v Nastavení → Služby a náklady.`,
  }
}

/**
 * After every import run that used the AI: at 80 % and 100 % of the year's reads the obec's admins are
 * told — once per level and licence year (Municipalities.scrapingRunsAlertState). A top-up or a bigger
 * package raises the quota, so the levels may be reached again within the same year; the state keeps the
 * quota they were sent at. Never throws.
 */
export async function checkScrapingRunsAlerts(payload: Payload, municipalityId: number, now: Date): Promise<void> {
  try {
    const fields = await findRunsFields(payload, municipalityId)
    const usage = await scrapingRunsUsageOf(payload, municipalityId, now, { fields })
    if (!usage.enabled || usage.quota <= 0) return
    const percent = (usage.used / usage.quota) * 100
    const level = percent >= 100 ? 100 : percent >= 80 ? 80 : null
    if (!level) return

    const [sentPeriod, sentLevel, sentQuota] = (fields.scrapingRunsAlertState ?? '').split('|')
    if (sentPeriod === usage.period.key && Number(sentQuota) === usage.quota && Number(sentLevel) >= level) return

    await payload.update({
      collection: 'municipalities',
      id: municipalityId,
      data: { scrapingRunsAlertState: `${usage.period.key}|${level}|${usage.quota}` },
      overrideAccess: true,
    })

    const adminIds = await getMunicipalityAdminUserIds(payload, municipalityId)
    const { title, message } = scrapingRunsAlertMessage(level, usage)
    const periodEnd = emailDate(new Date(usage.period.paidEnd.getTime() - 1).toISOString())
    await sendNotificationToMany(payload, adminIds, {
      category: 'obec_billing',
      title,
      message,
      link: '/admin-obce?tab=settings',
      email: composeEmail(`Lonvita: ${title}`, {
        preheader: `Využito ${usage.used.toLocaleString('cs-CZ')} z ${usage.quota.toLocaleString('cs-CZ')} načtení.`,
        blocks: [
          `${message.charAt(0).toLowerCase()}${message.slice(1)} Licenční rok končí ${periodEnd}.`,
          { button: ['Zobrazit čerpání', '/admin-obce?tab=settings'] },
        ],
      }),
    })
  } catch (error) {
    payload.logger.error({ err: error, municipalityId }, 'Scraping reads alert check failed')
  }
}

/** The same fields, for a caller that holds them already (loadImportContext). */
export { findRunsFields }
