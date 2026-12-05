import type { Payload } from 'payload'

import { recordAuditLog } from '@/collections/shared/auditLog'
import { escapeHtml, getMunicipalityAdminUserIds, sendNotificationToMany } from '@/collections/shared/notify'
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
 *   snapshots: over it, the next licence year is one band higher than this one (never more than one a
 *   year; its price capped at growthCapCzk); not over it, back to the band by size. Never below the band
 *   by size, never during the year, never back. A raise is only a proposal until a superadmin approves
 *   it (decideGrowthBand) — fake accounts in a self-chosen home obec mustn't raise its price on their
 *   own; only then is the obec told. Not approved by the year's start, the band stays as it was.
 *   Decided only once both snapshots are in (one alone is too easy to skew), from the two months
 *   ending a quarter before the next licence year — not year-old data for a licence that starts in
 *   November or December. Users are never blocked.
 * - A band set by hand (Municipalities.licenceTier) or the contract's own price (licenceCustomYearlyCzk)
 *   are the contract's — the job leaves them alone. A lapsed licence isn't renewed, so nothing is fixed.
 */

export type TierReviewResult = { fixed: number; evaluated: number; raised: number; failed: number }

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
      logger.error('Licence tier review failed', { event: 'billing.tier_review_failed', municipalityId: m.id, ...serializeError(error) })
    }
  }
  if (result.fixed || result.evaluated || result.failed) logger.info('Licence tiers reviewed', { event: 'billing.tiers_reviewed', ...result })
  return result
}

async function reviewOne(payload: Payload, catalog: BillingCatalog, m: TierDoc, now: Date, result: TierReviewResult): Promise<void> {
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
    const decided = approved ? m.licenceNextTier! : decidedFor ? Math.min(m.licenceNextTier!, current ?? base) : base
    if (decidedFor && !approved) {
      logger.warn('Growth band not approved by the licence year\'s start — the band stays', {
        event: 'billing.licence_tier_unapproved',
        municipalityId: m.id,
      })
    }
    current = Math.min(top, Math.max(base, decided))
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
  const nextTier = over ? Math.min(top, current + 1) : base
  const raised = nextTier > current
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
    logger.warn(`Growth band proposed: licence band ${current} → ${nextTier} from the next licence year (${average} active users, ${included} included) — awaiting approval`, {
      event: 'billing.licence_tier_raised',
      municipalityId: m.id,
    })
    return
  }
  await announceNextTier(payload, catalog, m.id, { current, nextTier, average, included, from: next.start })
}

/** The obec sees no prices — only what changes and why. */
async function announceNextTier(
  payload: Payload,
  catalog: BillingCatalog,
  municipalityId: number,
  { current, nextTier, average, included, from: start }: { current: number; nextTier: number; average: number; included: number; from: Date },
): Promise<void> {
  const tiers = catalog.licenceTiers
  const raised = nextTier > current
  const from = start.toLocaleDateString('cs-CZ', { timeZone: 'Europe/Prague' })
  const title = raised ? 'Od dalšího období vyšší licenční pásmo' : 'Od dalšího období zpět pásmo podle velikosti obce'
  const message = raised
    ? `Průměrný počet aktivních uživatelů obce na konci posledních dvou měsíců (${average}) přesáhl ${catalog.activeUsersIncludedPercent} % ` +
      `obyvatel, které jsou v ceně licence (${included}). Od ${from} bude obec v pásmu pro ${tierRangeLabel(tiers, nextTier)} obyvatel, ` +
      'o jedno výš než teď. Uživatelé se nijak neomezují. Novou cenu vám pošle provozovatel Lonvity.'
    : `Počet aktivních uživatelů obce (${average}) je opět v ceně licence (${included}). ` +
      `Od ${from} bude obec v pásmu podle své velikosti (${tierRangeLabel(tiers, nextTier)} obyvatel).`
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
      average: m.licenceNextTierUsers ?? 0,
      included,
      from: next.start,
    })
  }
  return { ok: true }
}
