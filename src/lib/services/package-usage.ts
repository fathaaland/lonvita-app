import { sql } from '@payloadcms/db-postgres'
import type { Payload } from 'payload'

import { getBillingCatalog } from '@/lib/billing/catalog'
import { licencePeriodOf, monthRange, pragueMonthKey } from '@/lib/billing/period'
import { csvCell } from '@/lib/billing/report'
import { creditPercent, creditTotalsOf } from '@/lib/billing/ai-credit'
import { smsHardLimitOf, smsQuotaOf } from '@/lib/billing/sms'
import { MUNICIPALITY_ORGANIZATION_TYPE } from '@/lib/organizations'
import { relationNumber } from '@/lib/relations'
import { reportDb } from '@/lib/db/report-db'

/**
 * Who of the obec used how much in a licence year — SMS parts, the AI credit of the event import,
 * and e-mails about its events. The obec's own use (its admins' imports, its
 * own events) is one row; each organizer's organization another. Only this obec's own: everything is
 * charged to the obec of the event or source it was done for, and a ledger row never keeps an
 * organization of another obec (lib/billing/attribution) — a mikroregion shares nothing here, each obec
 * and its organizers use only that obec's package. What the obec does about it (re-billing its
 * organizers) is its own business: nothing here limits anyone beyond the obec's package itself.
 *
 * For the obec's admins: tokens, AI calls and dollars are the platform's internal matter and never
 * here — the AI is told as a share of the obec's credit (lib/billing/ai-credit). Read off the ledgers (sms-messages, usage-events, email-usage).
 * SMS from before the ledger kept whose they were make the "unattributed" row.
 */

export type UsagePeriodChoice = 'current' | 'previous'

export type PackageUsageRow = {
  /** Stable within the response — the months' series refer to it. */
  key: string
  /** `obec` — the obec itself; `organization` — an organizer's; `unattributed` — SMS from before. */
  kind: 'obec' | 'organization' | 'unattributed'
  organizationId: number | null
  name: string
  /** The organizer who owns it — for an organization only. */
  ownerName: string | null
  smsParts: number
  smsOverageParts: number
  /** Reads with the AI (a run in which the AI answered) — for information, nothing is limited by it. */
  aiRuns: number
  /** Its part of the obec's AI credit of the year, in % — null when the obec doesn't have the AI. */
  aiCredit: number | null
  /** People mailed about its events. */
  emails: number
}

export type UsageMonth = {
  /** "2027-01" */
  month: string
  /** Per row key. */
  sms: Record<string, number>
  /** % of the year's credit. */
  aiCredit: Record<string, number>
  emails: Record<string, number>
}

/** When a quota runs out at the pace of the year so far — null when it won't within the period. */
export type UsageForecast = {
  quota: number
  used: number
  exhausted: boolean
  exhaustsAt: string | null
}

export type PackageUsage = {
  period: UsagePeriodChoice
  periodStart: string
  periodEnd: string
  totals: {
    smsParts: number
    smsOverageParts: number
    aiRuns: number
    aiCredit: number | null
    emails: number
  }
  /** What the obec has — null for a service it doesn't. */
  quotas: { sms: number | null; smsHardLimit: number | null }
  /** The current period only. */
  forecast: { sms: UsageForecast | null; aiCredit: UsageForecast | null }
  rows: PackageUsageRow[]
  months: UsageMonth[]
  smsByEvent: { eventId: number; title: string; organizationName: string; parts: number }[]
  aiBySource: { sourceId: number | null; label: string; organizationName: string; runs: number; aiCredit: number | null }[]
  emailsByKind: { kind: string; label: string; recipients: number }[]
}

type Key = string
const OBEC: Key = 'obec'
const UNATTRIBUTED: Key = 'unattributed'
const DAY_MS = 24 * 60 * 60 * 1000

export const EMAIL_KIND_LABELS: Record<string, string> = {
  cancellation: 'Zrušení akce',
  change: 'Změna akce',
  message: 'Zpráva pořadatele',
  reminder: 'Připomínka',
  feedback: 'Žádost o hodnocení',
}

/** The months of [from, to) in Prague, "2027-01" each. */
function monthsBetween(from: Date, to: Date): string[] {
  const months: string[] = []
  let month = pragueMonthKey(from)
  const last = pragueMonthKey(new Date(to.getTime() - 1))
  // A period is a year or so — never more than a few dozen months, even a lapsed one cut at `now`.
  for (let i = 0; i < 120; i++) {
    months.push(month)
    if (month === last) break
    month = pragueMonthKey(monthRange(month).to)
  }
  return months
}

export function forecastOf(quota: number | null, used: number, from: Date, to: Date, now: Date): UsageForecast | null {
  if (quota === null || quota <= 0) return null
  if (used >= quota) return { quota, used, exhausted: true, exhaustsAt: null }
  const elapsed = now.getTime() - from.getTime()
  // Under a week the pace says little.
  if (used <= 0 || elapsed < 7 * DAY_MS) return { quota, used, exhausted: false, exhaustsAt: null }
  const at = now.getTime() + ((quota - used) / used) * elapsed
  return { quota, used, exhausted: false, exhaustsAt: at < to.getTime() ? new Date(at).toISOString() : null }
}

export async function getPackageUsage(
  payload: Payload,
  municipalityId: number,
  now: Date,
  choice: UsagePeriodChoice = 'current',
): Promise<PackageUsage> {
  const [municipality, catalog] = await Promise.all([
    payload.findByID({
      collection: 'municipalities',
      id: municipalityId,
      depth: 0,
      overrideAccess: true,
      select: {
        name: true,
        licencePeriodStart: true,
        licencePeriodEnd: true,
        licencePaidUntil: true,
        smsEnabled: true,
        smsPackage: true,
        smsQuotaOverride: true,
        importAiEnabled: true,
        scrapingPackage: true,
        scrapingCreditUsdOverride: true,
        aiCreditBasis: true,
      },
    }),
    getBillingCatalog(payload),
  ])
  const current = licencePeriodOf(municipality, now)
  // The year before: the period the moment before this one began falls in.
  const period = choice === 'previous' ? licencePeriodOf(municipality, new Date(current.start.getTime() - 1)) : current
  const start = period.start
  const end = choice === 'previous' ? current.start : period.paidEnd
  // What's counted reaches into the future for a lapsed licence (period.end is open) — `to` is the
  // ledgers' bound, `end` the period as shown.
  const to = choice === 'previous' ? current.start : period.end
  const from = start.toISOString()
  const toIso = to.toISOString()
  // Only shown to the obec — the read replica when there is one (lib/db/report-db).
  const db = reportDb(payload)
  const month = (column: string) => sql.raw(`to_char(${column} AT TIME ZONE 'Europe/Prague', 'YYYY-MM')`)

  // Summed in the database — a year of an obec's SMS, AI calls and e-mails is thousands of rows.
  const [sms, ai, emails, smsEvents, aiSources, emailKinds] = await Promise.all([
    db.execute<{ organization_id: number | null; month: string; parts: string; overage_parts: string }>(sql`
      SELECT organization_id, ${month('created_at')} AS month,
        COALESCE(SUM(COALESCE(parts, 1)), 0) AS parts,
        COALESCE(SUM(COALESCE(parts, 1)) FILTER (WHERE overage), 0) AS overage_parts
      FROM sms_messages
      WHERE municipality_id = ${municipalityId} AND created_at >= ${from} AND created_at < ${toIso}
      GROUP BY organization_id, month
    `),
    // The cost of every call, as the credit counts it; the reads only where the AI answered.
    db.execute<{ organization_id: number | null; month: string; runs: string; cost: string }>(sql`
      SELECT organization_id, ${month('created_at')} AS month,
        COUNT(DISTINCT import_run_id) FILTER (WHERE status = 'success') AS runs,
        COALESCE(SUM(cost_usd), 0) AS cost
      FROM usage_events
      WHERE municipality_id = ${municipalityId} AND created_at >= ${from} AND created_at < ${toIso}
      GROUP BY organization_id, month
    `),
    db.execute<{ organization_id: number | null; month: string; recipients: string }>(sql`
      SELECT organization_id, ${month('created_at')} AS month, COALESCE(SUM(recipients), 0) AS recipients
      FROM email_usage
      WHERE municipality_id = ${municipalityId} AND created_at >= ${from} AND created_at < ${toIso}
      GROUP BY organization_id, month
    `),
    // The cancellation an SMS was about — its request id is `event-cancelled-<event>-<job>-<user>`.
    db.execute<{ event_id: number; title: string | null; organization_id: number | null; parts: string }>(sql`
      SELECT s.event_id, e.title, MIN(s.organization_id) AS organization_id, SUM(s.parts) AS parts
      FROM (
        SELECT substring(request_id from '^event-cancelled-([0-9]+)-')::int AS event_id, organization_id, COALESCE(parts, 1) AS parts
        FROM sms_messages
        WHERE municipality_id = ${municipalityId} AND created_at >= ${from} AND created_at < ${toIso}
          AND request_id ~ '^event-cancelled-[0-9]+-'
      ) s
      LEFT JOIN events e ON e.id = s.event_id
      GROUP BY s.event_id, e.title
      ORDER BY parts DESC
      LIMIT 100
    `),
    db.execute<{
      event_source_id: number | null
      label: string | null
      organization_id: number | null
      runs: string
      cost: string
    }>(sql`
      SELECT u.event_source_id, es.label, u.organization_id,
        COUNT(DISTINCT u.import_run_id) FILTER (WHERE u.status = 'success') AS runs,
        COALESCE(SUM(u.cost_usd), 0) AS cost
      FROM usage_events u
      LEFT JOIN event_sources es ON es.id = u.event_source_id
      WHERE u.municipality_id = ${municipalityId}
        AND u.created_at >= ${from} AND u.created_at < ${toIso}
      GROUP BY u.event_source_id, es.label, u.organization_id
      ORDER BY cost DESC
      LIMIT 100
    `),
    db.execute<{ kind: string; recipients: string }>(sql`
      SELECT kind, COALESCE(SUM(recipients), 0) AS recipients
      FROM email_usage
      WHERE municipality_id = ${municipalityId} AND created_at >= ${from} AND created_at < ${toIso}
      GROUP BY kind
    `),
  ])

  const organizationIds = [
    ...new Set(
      [...sms.rows, ...ai.rows, ...emails.rows, ...smsEvents.rows, ...aiSources.rows]
        .map((r) => relationNumber(r.organization_id))
        .filter((id): id is number => id !== null),
    ),
  ]
  const organizations =
    organizationIds.length > 0
      ? (
          await payload.find({
            collection: 'organizations',
            where: { id: { in: organizationIds } },
            select: { name: true, type: true, owner: true, municipality: true },
            depth: 0,
            pagination: false,
            overrideAccess: true,
          })
        ).docs
      : []
  const byId = new Map(organizations.map((o) => [o.id, o]))

  const ownerIds = [...new Set(organizations.map((o) => relationNumber(o.owner)).filter((id): id is number => id !== null))]
  const profiles =
    ownerIds.length > 0
      ? await payload.find({
          collection: 'profiles',
          where: { user: { in: ownerIds } },
          select: { user: true, fullName: true },
          depth: 0,
          pagination: false,
          overrideAccess: true,
        })
      : { docs: [] as { user: unknown; fullName?: string | null }[] }
  const ownerNames = new Map(profiles.docs.map((p) => [relationNumber(p.user), p.fullName ?? null]))

  /** The obec's own organization is the obec — its events and its admins' imports are one row. */
  const keyOf = (organizationId: number | null, ledger: 'sms' | 'other'): Key => {
    if (organizationId === null) return ledger === 'sms' ? UNATTRIBUTED : OBEC
    const organization = byId.get(organizationId)
    return organization?.type === MUNICIPALITY_ORGANIZATION_TYPE && relationNumber(organization.municipality) === municipalityId
      ? OBEC
      : String(organizationId)
  }
  const obecName = `Obec ${municipality.name}`
  const nameOf = (key: Key) =>
    key === OBEC
      ? obecName
      : key === UNATTRIBUTED
        ? 'Bez přiřazení (SMS odeslané před evidencí po organizátorech)'
        : (byId.get(Number(key))?.name ?? 'Smazaná organizace')

  const rows = new Map<Key, PackageUsageRow>()
  const rowFor = (key: Key): PackageUsageRow => {
    let row = rows.get(key)
    if (row) return row
    const organization = key === OBEC || key === UNATTRIBUTED ? null : byId.get(Number(key))
    const ownerId = relationNumber(organization?.owner)
    row = {
      key,
      kind: key === OBEC ? 'obec' : key === UNATTRIBUTED ? 'unattributed' : 'organization',
      organizationId: organization?.id ?? null,
      name: nameOf(key),
      ownerName: ownerId !== null ? (ownerNames.get(ownerId) ?? null) : null,
      smsParts: 0,
      smsOverageParts: 0,
      aiRuns: 0,
      aiCredit: null,
      emails: 0,
    }
    rows.set(key, row)
    return row
  }

  // The current year's months up to now; a past year's all of them.
  const monthKeys = monthsBetween(start, choice === 'current' ? new Date(Math.min(now.getTime(), end.getTime()) + 1) : end)
  const months = new Map<string, UsageMonth>(monthKeys.map((m) => [m, { month: m, sms: {}, aiCredit: {}, emails: {} }]))
  const addMonth = (m: string, series: 'sms' | 'aiCredit' | 'emails', key: Key, value: number) => {
    let entry = months.get(m)
    if (!entry) {
      entry = { month: m, sms: {}, aiCredit: {}, emails: {} }
      months.set(m, entry)
    }
    entry[series][key] = (entry[series][key] ?? 0) + value
  }

  for (const r of sms.rows) {
    const key = keyOf(relationNumber(r.organization_id), 'sms')
    const row = rowFor(key)
    row.smsParts += Number(r.parts)
    row.smsOverageParts += Number(r.overage_parts)
    addMonth(r.month, 'sms', key, Number(r.parts))
  }
  const creditUsd = municipality.importAiEnabled
    ? (await creditTotalsOf(payload, municipalityId, { start, end: to, key: period.key }, municipality, catalog)).totalUsd
    : null
  const creditShare = (usd: number) => (creditUsd === null ? null : creditPercent(usd, creditUsd))
  /** USD per row — turned into shares of the credit only once summed. */
  const spent = new Map<Key, number>()
  for (const r of ai.rows) {
    const key = keyOf(relationNumber(r.organization_id), 'other')
    rowFor(key).aiRuns += Number(r.runs)
    spent.set(key, (spent.get(key) ?? 0) + Number(r.cost))
    const share = creditShare(Number(r.cost))
    if (share !== null) addMonth(r.month, 'aiCredit', key, share)
  }
  for (const r of emails.rows) {
    const key = keyOf(relationNumber(r.organization_id), 'other')
    rowFor(key).emails += Number(r.recipients)
    addMonth(r.month, 'emails', key, Number(r.recipients))
  }

  for (const row of rows.values()) row.aiCredit = creditShare(spent.get(row.key) ?? 0)

  const list = [...rows.values()]
  const order = { obec: 0, organization: 1, unattributed: 2 } as const
  list.sort(
    (a, b) =>
      order[a.kind] - order[b.kind] ||
      b.smsParts + b.aiRuns + b.emails - (a.smsParts + a.aiRuns + a.emails) ||
      a.name.localeCompare(b.name, 'cs'),
  )
  const sum = (pick: (r: PackageUsageRow) => number) => list.reduce((total, r) => total + pick(r), 0)

  const smsQuota = municipality.smsEnabled ? smsQuotaOf(municipality, catalog) : null
  const creditUsed = creditShare([...spent.values()].reduce((total, usd) => total + usd, 0))
  const totals = {
    smsParts: sum((r) => r.smsParts),
    smsOverageParts: sum((r) => r.smsOverageParts),
    aiRuns: sum((r) => r.aiRuns),
    aiCredit: creditUsed,
    emails: sum((r) => r.emails),
  }

  const organizationName = (organizationId: number | null) => nameOf(keyOf(organizationId, 'other'))
  return {
    period: choice,
    periodStart: start.toISOString(),
    periodEnd: end.toISOString(),
    totals,
    quotas: {
      sms: smsQuota,
      smsHardLimit: smsQuota === null ? null : smsHardLimitOf(smsQuota, catalog),
    },
    forecast:
      choice === 'current'
        ? {
            sms: forecastOf(smsQuota, totals.smsParts, start, period.paidEnd, now),
            aiCredit: creditUsed === null ? null : forecastOf(100, creditUsed, start, period.paidEnd, now),
          }
        : { sms: null, aiCredit: null },
    rows: list,
    months: [...months.values()].sort((a, b) => a.month.localeCompare(b.month)),
    smsByEvent: smsEvents.rows.map((r) => ({
      eventId: Number(r.event_id),
      title: r.title ?? 'Smazaná akce',
      organizationName: organizationName(relationNumber(r.organization_id)),
      parts: Number(r.parts),
    })),
    aiBySource: aiSources.rows.map((r) => ({
      sourceId: relationNumber(r.event_source_id),
      label: r.event_source_id === null ? 'Vložený text nebo soubor' : (r.label ?? 'Smazaný zdroj'),
      organizationName: organizationName(relationNumber(r.organization_id)),
      runs: Number(r.runs),
      aiCredit: creditShare(Number(r.cost)),
    })),
    emailsByKind: emailKinds.rows
      .map((r) => ({ kind: r.kind, label: EMAIL_KIND_LABELS[r.kind] ?? r.kind, recipients: Number(r.recipients) }))
      .sort((a, b) => b.recipients - a.recipients),
  }
}

/** For re-billing the organizers: who used what in the period, then month by month. Semicolon-separated
 * with a BOM — what Czech Excel opens straight away. */
export function packageUsageCsv(usage: PackageUsage): string {
  // A decimal comma — Czech Excel reads a point as text or a date.
  const percent = (value: number | null) => (value === null ? null : String(value).replace('.', ','))
  const line = (cells: unknown[]) => cells.map(csvCell).join(';')
  const date = (iso: string) => new Date(iso).toLocaleDateString('cs-CZ', { timeZone: 'Europe/Prague' })
  const lastDay = date(new Date(new Date(usage.periodEnd).getTime() - 1).toISOString())
  const lines = [
    line([`Čerpání balíčků obce, licenční období ${date(usage.periodStart)} – ${lastDay}`]),
    line(['Kdo', 'Organizátor', 'SMS', 'z toho přečerpání', 'Kredit na AI (%)', 'Načtení akcí pomocí AI', 'E-maily']),
    ...usage.rows.map((r) => line([r.name, r.ownerName, r.smsParts, r.smsOverageParts, percent(r.aiCredit), r.aiRuns, r.emails])),
    line([
      'Celkem',
      null,
      usage.totals.smsParts,
      usage.totals.smsOverageParts,
      percent(usage.totals.aiCredit),
      usage.totals.aiRuns,
      usage.totals.emails,
    ]),
    '',
    line(['Po měsících']),
    line(['Měsíc', 'Kdo', 'SMS', 'Kredit na AI (%)', 'E-maily']),
    ...usage.months.flatMap((m) =>
      usage.rows
        .filter((r) => (m.sms[r.key] ?? 0) + (m.aiCredit[r.key] ?? 0) + (m.emails[r.key] ?? 0) > 0)
        .map((r) => line([m.month, r.name, m.sms[r.key] ?? 0, percent(m.aiCredit[r.key] ?? 0), m.emails[r.key] ?? 0])),
    ),
    '',
    line(['SMS po zrušených akcích']),
    line(['Akce', 'Kdo', 'SMS']),
    ...usage.smsByEvent.map((e) => line([e.title, e.organizationName, e.parts])),
    '',
    line(['AI po zdrojích']),
    line(['Zdroj', 'Kdo', 'Kredit na AI (%)', 'Načtení']),
    ...usage.aiBySource.map((s) => line([s.label, s.organizationName, percent(s.aiCredit), s.runs])),
  ]
  return `﻿${lines.join('\r\n')}\r\n`
}
