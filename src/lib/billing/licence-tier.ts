import type { Payload } from 'payload'

import { recordAuditLog } from '@/collections/shared/auditLog'
import { escapeHtml, getMunicipalityAdminUserIds, sendNotificationToMany } from '@/collections/shared/notify'
import { pragueWallTimeToIso } from '@/lib/import/time'
import { logger, serializeError } from '@/lib/logger'

import { listActiveUserSnapshots } from './active-users'
import { getBillingCatalog, tierForPopulation, tierRangeLabel, type BillingCatalog } from './catalog'
import { licencePeriodOf, pragueMonthKey } from './period'

/**
 * Licenční pásmo (Ceník 2027, interní podklad 13. 11. 2026):
 *
 * - The band is by the obec's INHABITANTS, fixed for each licence year at its start — a number of
 *   inhabitants entered mid-year counts from the next year.
 * - Growth band: active users (lib/billing/active-users) up to activeUsersIncludedPercent of the
 *   inhabitants are in the price. Evaluated each autumn from the end-of-September and end-of-October
 *   snapshots: over it, the next licence year is one band above the band by size (its price capped at
 *   growthCapCzk); not over it, the band by size.
 * - The contract (smlouva čl. 6.11): a band never moves by more than one a year, up or down, whatever the
 *   reason — an obec whose size jumped two bands gets there in two years — and a raise counts only if
 *   the obec was told in time (announceBy). Never during the year. A raise is only a proposal until a superadmin approves
 *   it (decideGrowthBand) — fake accounts in a self-chosen home obec mustn't raise its price on their
 *   own; only then is the obec told. Not approved by the year's start, the band stays as it was.
 *   Decided only once both snapshots are in (one alone is too easy to skew), from the two months
 *   ending a quarter before the next licence year — not year-old data for a licence that starts in
 *   November or December. Users are never blocked.
 * - A band set by hand (Municipalities.licenceTier) or the contract's own price (licenceCustomYearlyCzk)
 *   are the contract's — the job leaves them alone. A lapsed licence isn't renewed, so nothing is fixed.
 */

export type TierReviewResult = { fixed: number; evaluated: number; raised: number; failed: number }

/** The last moment the obec may be told of a raise for the licence year starting at `start` — the 15th of
 * the month it's decided in, for a calendar year 15. 11. (smlouva čl. 6.11: by then and at least 30 days ahead). */
export function announceBy(start: Date): Date {
  const { fromMonth } = growthEvaluationOf(pragueMonthKey(start))
  return new Date(pragueWallTimeToIso(`${fromMonth}-16`, null))
}

/** `tier` no more than one band from `current`. */
const withinOneBand = (tier: number, current: number): number => Math.min(current + 1, Math.max(current - 1, tier))

/** How many months before the next licence year the growth band is decided — for a calendar year
 * in November, from the snapshots of the end of September and October (taken 1. 10. and 1. 11.). */
export const GROWTH_EVALUATION_MONTHS_AHEAD = 2

/** `YYYY-MM` shifted by `delta` months. */
const shiftMonthKey = (key: string, delta: number): string => {
  const [y, m] = key.split('-').map(Number)
  const index = y * 12 + (m - 1) + delta
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`
}

/** The snapshot months the band for a licence year starting in `startMonthKey` is decided by, and the
 * month from which it is decided. For 1. 1.: snapshots `…-10` and `…-11`, decided from November. */
export function growthEvaluationOf(startMonthKey: string): { snapshotMonths: [string, string]; fromMonth: string } {
  const fromMonth = shiftMonthKey(startMonthKey, -GROWTH_EVALUATION_MONTHS_AHEAD)
  return { snapshotMonths: [shiftMonthKey(fromMonth, -1), fromMonth], fromMonth }
}

type TierDoc = {
  id: number
  name: string
  population?: number | null
  licencePeriodStart?: string | null
  licencePeriodEnd?: string | null
  licencePaidUntil?: string | null
  licenceTier?: number | null
  licenceCustomYearlyCzk?: number | null
  licenceBilledTier?: number | null
  licenceBilledTierPeriod?: string | null
  licenceNextTier?: number | null
  licenceNextTierPeriod?: string | null
  licenceNextTierApproval?: GrowthBandApproval | null
}

export type GrowthBandApproval = 'pending' | 'approved' | 'rejected'

/** Daily (worker billing-status): every obec's band against its licence year — fixed at its start, and
 * the next year's decided in the autumn. */
export async function reviewLicenceTiers(payload: Payload, now: Date = new Date()): Promise<TierReviewResult> {
  const result: TierReviewResult = { fixed: 0, evaluated: 0, raised: 0, failed: 0 }
  const catalog = await getBillingCatalog(payload)
  const obce = await payload.find({
    collection: 'municipalities',
    where: { billingStatus: { not_equals: 'terminated' } },
    select: {
      name: true,
      population: true,
      licencePeriodStart: true,
      licencePeriodEnd: true,
      licencePaidUntil: true,
      licenceTier: true,
      licenceCustomYearlyCzk: true,
      licenceBilledTier: true,
      licenceBilledTierPeriod: true,
      licenceNextTier: true,
      licenceNextTierPeriod: true,
      licenceNextTierApproval: true,
    },
    depth: 0,
    pagination: false,
    overrideAccess: true,
  })
  for (const m of obce.docs as TierDoc[]) {
    try {
      await reviewOne(payload, catalog, m, now, result)
    } catch (error) {
      result.failed++
      logger.error('Licence tier review failed', {
        event: 'billing.tier_review_failed',
        municipalityId: m.id,
        ...serializeError(error),
      })
    }
  }
  if (result.fixed || result.evaluated || result.failed)
    logger.info('Licence tiers reviewed', { event: 'billing.tiers_reviewed', ...result })
  return result
}

async function reviewOne(
  payload: Payload,
  catalog: BillingCatalog,
  m: TierDoc,
  now: Date,
  result: TierReviewResult,
): Promise<void> {
  // The contract's own terms, or a licence nobody renewed — nothing for the job to decide.
  if (m.licenceTier != null || m.licenceCustomYearlyCzk != null) return
  if (typeof m.population !== 'number') return
  const period = licencePeriodOf(m, now)
  if (period.lapsed) return

  const tiers = catalog.licenceTiers
  const top = tiers.length - 1
  const base = tierForPopulation(tiers, m.population)

  // A new licence year: its band — by size, plus the growth band decided for it in the autumn. A raise
  // nobody approved (pending, rejected) leaves the band where it was.
  let current = m.licenceBilledTier
  if (m.licenceBilledTierPeriod !== period.key || current == null) {
    const decidedFor = m.licenceNextTierPeriod === period.key && m.licenceNextTier != null
    const approved = decidedFor && (m.licenceNextTierApproval ?? 'approved') === 'approved'
    // The first year is by size; after it a raise the obec wasn't told of never counts.
    const decided = approved ? m.licenceNextTier! : Math.min(decidedFor ? m.licenceNextTier! : base, current ?? base)
    if (decidedFor && !approved) {
      logger.warn("Growth band not approved by the licence year's start — the band stays", {
        event: 'billing.licence_tier_unapproved',
        municipalityId: m.id,
      })
    }
    current = Math.min(top, current == null ? base : withinOneBand(decided, current))
    await payload.update({
      collection: 'municipalities',
      id: m.id,
      data: { licenceBilledTier: current, licenceBilledTierPeriod: period.key },
      overrideAccess: true,
    })
    await recordAuditLog(payload, {
      action: 'municipalities.licence-tier-fixed',
      actor: null,
      targetCollection: 'municipalities',
      targetId: m.id,
      municipality: m.id,
      metadata: { periodKey: period.key, tier: current, baseTier: base, population: m.population },
    })
    result.fixed++
  }

  // Before the next licence year: its band, once — when both snapshots it's decided by are in.
  const next = licencePeriodOf({ ...m, licencePaidUntil: null }, period.paidEnd)
  if (m.licenceNextTierPeriod === next.key) return
  const { snapshotMonths, fromMonth } = growthEvaluationOf(pragueMonthKey(next.start))
  if (pragueMonthKey(now) < fromMonth || now >= next.start) return
  const snapshots = (await listActiveUserSnapshots(payload, m.id, 6)).filter((s) => snapshotMonths.includes(s.month))
  if (snapshots.length < snapshotMonths.length) return
  const average = Math.round(snapshots.reduce((sum, s) => sum + s.activeUsers, 0) / snapshots.length)

  const included = Math.floor((m.population * catalog.activeUsersIncludedPercent) / 100)
  const over = average > included
  const nextTier = withinOneBand(over ? Math.min(top, base + 1) : base, current)
  const raised = nextTier > current
  // Too late to tell the obec — the band stays for another year.
  if (raised && now >= announceBy(next.start)) {
    logger.warn('Licence band not raised — the time to announce it has passed', {
      event: 'billing.licence_tier_announcement_missed',
      municipalityId: m.id,
    })
    return
  }
  await payload.update({
    collection: 'municipalities',
    id: m.id,
    data: {
      licenceNextTier: nextTier,
      licenceNextTierPeriod: next.key,
      licenceNextTierUsers: average,
      licenceNextTierApproval: raised ? 'pending' : 'approved',
    },
    overrideAccess: true,
  })
  await recordAuditLog(payload, {
    action: 'municipalities.licence-tier-evaluated',
    actor: null,
    targetCollection: 'municipalities',
    targetId: m.id,
    municipality: m.id,
    metadata: { nextPeriodKey: next.key, currentTier: current, nextTier, baseTier: base, activeUsers: average, included },
  })
  result.evaluated++
  if (nextTier === current) return

  if (raised) {
    result.raised++
    // The platform decides (decideGrowthBand); the obec hears nothing until then.
    logger.warn(
      `Growth band proposed: licence band ${current} → ${nextTier} from the next licence year (${average} active users, ${included} included) — awaiting approval`,
      {
        event: 'billing.licence_tier_raised',
        municipalityId: m.id,
      },
    )
    return
  }
  await announceNextTier(payload, catalog, m.id, { current, nextTier, base, average, included, from: next.start })
}

/** The obec sees no prices — only what changes and why. */
async function announceNextTier(
  payload: Payload,
  catalog: BillingCatalog,
  municipalityId: number,
  {
    current,
    nextTier,
    base,
    average,
    included,
    from: start,
  }: { current: number; nextTier: number; base: number; average: number; included: number; from: Date },
): Promise<void> {
  const tiers = catalog.licenceTiers
  const raised = nextTier > current
  const from = start.toLocaleDateString('cs-CZ', { timeZone: 'Europe/Prague' })
  const band = tierRangeLabel(tiers, nextTier)
  const title = raised ? 'Od dalšího období vyšší licenční pásmo' : 'Od dalšího období nižší licenční pásmo'
  const message =
    raised && nextTier <= base
      ? `Počet obyvatel obce odpovídá vyššímu licenčnímu pásmu. Od ${from} bude obec v pásmu pro ${band} obyvatel, ` +
        'o jedno výš než teď. Novou cenu vám pošle provozovatel Lonvity.'
      : raised
        ? `Průměrný počet aktivních uživatelů obce na konci posledních dvou měsíců (${average}) přesáhl ${catalog.activeUsersIncludedPercent} % ` +
          `obyvatel, které jsou v ceně licence (${included}). Od ${from} bude obec v pásmu pro ${band} obyvatel, ` +
          'o jedno výš než teď. Uživatelé se nijak neomezují. Novou cenu vám pošle provozovatel Lonvity.'
        : `Od ${from} bude obec v pásmu pro ${band} obyvatel, o jedno níž než teď — podle počtu obyvatel a aktivních uživatelů ` +
          `(${average}, v ceně licence jich je ${included}).`
  await sendNotificationToMany(payload, await getMunicipalityAdminUserIds(payload, municipalityId), {
    category: 'obec_billing',
    title,
    message,
    link: '/admin-obce?tab=settings',
    email: { subject: `Lonvita: ${title}`, body: `<p>${escapeHtml(message)}</p>` },
  })
}

/**
 * A superadmin's word on a proposed raise of the growth band. Approved: it's the next licence year's
 * band and the obec is told. Rejected: the band stays as it is this year. Only a pending proposal, and
 * only before that year starts.
 */
export async function decideGrowthBand(
  payload: Payload,
  municipalityId: number,
  decision: 'approve' | 'reject',
  actorId: number,
  now: Date = new Date(),
): Promise<{ ok: true } | { ok: false; error: string }> {
  const m = (await payload.findByID({
    collection: 'municipalities',
    id: municipalityId,
    depth: 0,
    overrideAccess: true,
  })) as TierDoc & { licenceNextTierUsers?: number | null }
  if (m.licenceNextTierApproval !== 'pending' || m.licenceNextTier == null || typeof m.population !== 'number') {
    return { ok: false, error: 'Obec nemá žádné růstové pásmo ke schválení.' }
  }
  const period = licencePeriodOf(m, now)
  const next = licencePeriodOf({ ...m, licencePaidUntil: null }, period.paidEnd)
  if (m.licenceNextTierPeriod !== next.key) return { ok: false, error: 'Návrh pásma se týká období, které už začalo.' }
  if (decision === 'approve' && now >= announceBy(next.start)) {
    return { ok: false, error: 'Lhůta pro oznámení vyššího pásma obci už uplynula — obec zůstane v dosavadním pásmu.' }
  }

  await payload.update({
    collection: 'municipalities',
    id: municipalityId,
    data: { licenceNextTierApproval: decision === 'approve' ? 'approved' : 'rejected' },
    overrideAccess: true,
  })
  await recordAuditLog(payload, {
    action: decision === 'approve' ? 'municipalities.licence-tier-approved' : 'municipalities.licence-tier-rejected',
    actor: actorId,
    targetCollection: 'municipalities',
    targetId: municipalityId,
    municipality: municipalityId,
    metadata: { nextPeriodKey: next.key, nextTier: m.licenceNextTier, activeUsers: m.licenceNextTierUsers ?? null },
  })
  if (decision === 'approve') {
    const catalog = await getBillingCatalog(payload)
    const current = m.licenceBilledTier ?? tierForPopulation(catalog.licenceTiers, m.population)
    const included = Math.floor((m.population * catalog.activeUsersIncludedPercent) / 100)
    await announceNextTier(payload, catalog, municipalityId, {
      current,
      nextTier: m.licenceNextTier,
      base: tierForPopulation(catalog.licenceTiers, m.population),
      average: m.licenceNextTierUsers ?? 0,
      included,
      from: next.start,
    })
  }
  return { ok: true }
}
