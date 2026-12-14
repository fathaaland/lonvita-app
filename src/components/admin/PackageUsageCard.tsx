'use client'

import { useEffect, useMemo, useState } from 'react'
import { Download, PieChart } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'

import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { useFontSize } from '@/contexts/FontSizeContext'
import { getPackageUsage } from '@/integrations/payload/queries'
import { FONT_SCALE } from '@/lib/accessibilityPrefs'
import { creditPercentLabel } from '@/lib/billing/credit-label'
import type { PackageUsage, PackageUsageRow, UsageForecast, UsagePeriodChoice } from '@/lib/services/package-usage'

const num = (value: number) => value.toLocaleString('cs-CZ')
const date = (iso: string) => new Date(iso).toLocaleDateString('cs-CZ', { timeZone: 'Europe/Prague' })
const lastDay = (iso: string) => date(new Date(new Date(iso).getTime() - 1).toISOString())
const monthLabel = (month: string) => {
  const [y, m] = month.split('-')
  return `${Number(m)}/${y.slice(2)}`
}

type Series = 'sms' | 'aiCredit' | 'emails'
const SERIES: { key: Series; label: string; unit: string }[] = [
  { key: 'sms', label: 'SMS', unit: 'SMS' },
  { key: 'aiCredit', label: 'Kredit na AI', unit: '% ročního kreditu na AI' },
  { key: 'emails', label: 'E-maily', unit: 'e-mailů' },
]
const ROW_VALUE: Record<Series, (r: PackageUsageRow) => number> = {
  sms: (r) => r.smsParts,
  aiCredit: (r) => r.aiCredit ?? 0,
  emails: (r) => r.emails,
}

/** Colours of the stacks — the obec first, then its organizers; past these, "Ostatní". */
const COLORS = ['hsl(var(--primary))', '#0ea5e9', '#f59e0b', '#10b981', '#8b5cf6', '#ef4444']
const MAX_STACKS = 5
const OTHERS = '__others'

function Meter({ used, limit }: { used: number; limit: number }) {
  const width = limit > 0 ? Math.min(100, (used / limit) * 100) : 0
  return (
    <div className="h-2 rounded-full bg-muted overflow-hidden" aria-hidden>
      <div className={`h-full rounded-full ${used >= limit ? 'bg-destructive' : 'bg-primary'}`} style={{ width: `${width}%` }} />
    </div>
  )
}

/** `runsOut` — "dojdou SMS", "dojde kredit". */
function ForecastNote({ forecast, runsOut }: { forecast: UsageForecast | null; runsOut: string }) {
  if (!forecast) return null
  if (forecast.exhausted) return <p className="text-xs text-destructive">Roční objem je vyčerpaný.</p>
  if (forecast.exhaustsAt) {
    return (
      <p className="text-xs text-warning">
        Při dosavadním tempu {runsOut} kolem {date(forecast.exhaustsAt)} — ještě před koncem licenčního roku.
      </p>
    )
  }
  return forecast.used > 0 ? <p className="text-xs text-muted-foreground">Při dosavadním tempu vystačí do konce roku.</p> : null
}

function Summary({ usage }: { usage: PackageUsage }) {
  const { totals, quotas, forecast } = usage
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="space-y-1">
        <div className="flex items-baseline justify-between text-sm">
          <span className="text-muted-foreground">SMS</span>
          <span className="font-semibold tabular-nums">
            {num(totals.smsParts)}
            {quotas.sms !== null && ` z ${num(quotas.sms)}`}
          </span>
        </div>
        {quotas.sms !== null ? (
          <Meter used={totals.smsParts} limit={quotas.sms} />
        ) : (
          <p className="text-xs text-muted-foreground">Obec nemá SMS objednané.</p>
        )}
        {totals.smsOverageParts > 0 && (
          <p className="text-xs text-muted-foreground">z toho přečerpání {num(totals.smsOverageParts)} SMS</p>
        )}
        <ForecastNote forecast={forecast.sms} runsOut="dojdou SMS" />
      </div>
      <div className="space-y-1">
        <div className="flex items-baseline justify-between text-sm">
          <span className="text-muted-foreground">Roční kredit na AI</span>
          {totals.aiCredit !== null && (
            <span className="font-semibold tabular-nums">vyčerpáno {creditPercentLabel(totals.aiCredit)}</span>
          )}
        </div>
        {totals.aiCredit !== null ? (
          <>
            <Meter used={totals.aiCredit} limit={100} />
            <p className="text-xs text-muted-foreground">
              Zbývá {creditPercentLabel(Math.max(0, 100 - totals.aiCredit))} · načtení akcí celkem: {num(totals.aiRuns)}
            </p>
          </>
        ) : (
          <p className="text-xs text-muted-foreground">Obec nemá načítání akcí objednané.</p>
        )}
        <ForecastNote forecast={forecast.aiCredit} runsOut="dojde kredit na AI" />
      </div>
      <div className="flex items-baseline justify-between text-sm">
        <span className="text-muted-foreground">E-maily o akcích (v licenci, bez limitu)</span>
        <span className="font-semibold tabular-nums">{num(totals.emails)}</span>
      </div>
    </div>
  )
}

/** Month by month, one stack per who used it — the obec and its biggest organizers, the rest together. */
function UsageChart({ usage }: { usage: PackageUsage }) {
  const [series, setSeries] = useState<Series>('sms')
  const { size } = useFontSize()
  const fs = (px: number) => px * FONT_SCALE[size]

  const { data, stacks } = useMemo(() => {
    const value = ROW_VALUE[series]
    // The obec itself first (always the same colour), then the organizers by how much they used.
    const ranked = usage.rows
      .filter((r) => value(r) > 0)
      .sort((a, b) => Number(b.kind === 'obec') - Number(a.kind === 'obec') || value(b) - value(a))
    const shown = ranked.slice(0, MAX_STACKS)
    const shownKeys = new Set(shown.map((r) => r.key))
    const hasOthers = ranked.length > MAX_STACKS
    const data = usage.months.map((m) => {
      const point: Record<string, number | string> = { month: monthLabel(m.month) }
      let others = 0
      for (const [key, v] of Object.entries(m[series])) {
        if (shownKeys.has(key)) point[key] = v
        else others += v
      }
      if (hasOthers) point[OTHERS] = others
      return point
    })
    const stacks = [
      ...shown.map((r) => ({ key: r.key, name: r.name })),
      ...(hasOthers ? [{ key: OTHERS, name: 'Ostatní pořadatelé' }] : []),
    ]
    return { data, stacks }
  }, [usage, series])

  const unit = SERIES.find((s) => s.key === series)!.unit
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Co graf ukazuje">
        {SERIES.map((s) => (
          <Button
            key={s.key}
            type="button"
            size="sm"
            role="tab"
            aria-selected={series === s.key}
            variant={series === s.key ? 'default' : 'outline'}
            onClick={() => setSeries(s.key)}
          >
            {s.label}
          </Button>
        ))}
      </div>
      {stacks.length === 0 ? (
        <p className="text-sm text-muted-foreground">V tomto období zatím nic ({unit}).</p>
      ) : (
        <div className="h-64" aria-label={`Graf: ${unit} po měsících podle toho, kdo je čerpal`}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 5, right: 5, left: -20, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
              <XAxis dataKey="month" tick={{ fontSize: fs(11) }} stroke="hsl(var(--muted-foreground))" />
              <YAxis tick={{ fontSize: fs(11) }} stroke="hsl(var(--muted-foreground))" allowDecimals={false} />
              <Tooltip
                contentStyle={{
                  backgroundColor: 'hsl(var(--card))',
                  border: '1px solid hsl(var(--border))',
                  borderRadius: 8,
                  fontSize: fs(12),
                }}
              />
              <Legend wrapperStyle={{ fontSize: fs(12) }} />
              {stacks.map((s, i) => (
                <Bar key={s.key} dataKey={s.key} name={s.name} stackId="who" fill={COLORS[i % COLORS.length]} />
              ))}
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  )
}

function WhoTable({ usage }: { usage: PackageUsage }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-muted-foreground">
            <th className="py-2 pr-2 font-medium">Kdo</th>
            <th className="py-2 px-2 font-medium text-right">SMS</th>
            <th className="py-2 px-2 font-medium text-right">Kredit na AI</th>
            <th className="py-2 pl-2 font-medium text-right">E-maily</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {usage.rows.map((row) => (
            <tr key={row.key}>
              <td className="py-2 pr-2">
                <p className="font-semibold break-words">{row.name}</p>
                {row.ownerName && <p className="text-xs text-muted-foreground">{row.ownerName}</p>}
              </td>
              <td className="py-2 px-2 text-right tabular-nums">
                {num(row.smsParts)}
                {row.smsOverageParts > 0 && (
                  <span className="block text-xs text-muted-foreground">přečerp. {num(row.smsOverageParts)}</span>
                )}
              </td>
              <td className="py-2 px-2 text-right tabular-nums">
                {row.aiCredit === null ? '—' : creditPercentLabel(row.aiCredit)}
                {row.aiRuns > 0 && <span className="block text-xs text-muted-foreground">načtení: {num(row.aiRuns)}</span>}
              </td>
              <td className="py-2 pl-2 text-right tabular-nums">{num(row.emails)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Details({ usage }: { usage: PackageUsage }) {
  if (usage.smsByEvent.length + usage.aiBySource.length + usage.emailsByKind.length === 0) return null
  return (
    <details className="text-sm">
      <summary className="cursor-pointer font-semibold">Podrobnosti — SMS po akcích, AI po zdrojích, e-maily po druhu</summary>
      <div className="mt-3 space-y-4">
        {usage.smsByEvent.length > 0 && (
          <div>
            <p className="font-semibold mb-1">SMS po zrušených akcích</p>
            <ul className="divide-y divide-border">
              {usage.smsByEvent.map((e) => (
                <li key={e.eventId} className="py-1.5 flex justify-between gap-3">
                  <span className="min-w-0 break-words">
                    {e.title} <span className="text-xs text-muted-foreground">· {e.organizationName}</span>
                  </span>
                  <span className="tabular-nums shrink-0">{num(e.parts)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {usage.aiBySource.length > 0 && (
          <div>
            <p className="font-semibold mb-1">Kredit na AI po zdrojích</p>
            <ul className="divide-y divide-border">
              {usage.aiBySource.map((s) => (
                <li key={`${s.sourceId ?? 'manual'}-${s.organizationName}`} className="py-1.5 flex justify-between gap-3">
                  <span className="min-w-0 break-words">
                    {s.label} <span className="text-xs text-muted-foreground">· {s.organizationName}</span>
                  </span>
                  <span className="tabular-nums shrink-0 text-right">
                    {s.aiCredit === null ? '—' : creditPercentLabel(s.aiCredit)}
                    <span className="block text-xs text-muted-foreground">načtení: {num(s.runs)}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {usage.emailsByKind.length > 0 && (
          <div>
            <p className="font-semibold mb-1">E-maily po druhu</p>
            <ul className="divide-y divide-border">
              {usage.emailsByKind.map((k) => (
                <li key={k.kind} className="py-1.5 flex justify-between gap-3">
                  <span>{k.label}</span>
                  <span className="tabular-nums">{num(k.recipients)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </details>
  )
}

/**
 * Who of the obec used how much in a licence year (api/municipalities/:id/package-usage) — the obec
 * itself and each organizer: SMS and the AI credit against the packages, e-mails about their events,
 * month by month, with the pace of the year and a CSV for re-billing the organizers. For the obec's
 * admins — what they do about someone's use is up to them — and the superadmin's page of the obec.
 */
export function PackageUsageCard({ municipalityId }: { municipalityId: string }) {
  const [period, setPeriod] = useState<UsagePeriodChoice>('current')
  const [loaded, setLoaded] = useState<{ period: UsagePeriodChoice; usage: PackageUsage } | null>(null)
  const [failed, setFailed] = useState(false)
  // A switch of the period shows "Načítám…" until its own figures arrive, not the other year's.
  const usage = loaded?.period === period ? loaded.usage : null

  useEffect(() => {
    let current = true
    getPackageUsage(municipalityId, period)
      .then((u) => {
        if (!current) return
        setLoaded({ period, usage: u })
        setFailed(false)
      })
      .catch(() => current && setFailed(true))
    return () => {
      current = false
    }
  }, [municipalityId, period])

  const csvHref = `/api/municipalities/${municipalityId}/package-usage?format=csv${period === 'previous' ? '&period=previous' : ''}`
  return (
    <Card>
      <CardContent className="p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <PieChart className="h-5 w-5 text-primary" />
            <p className="font-bold">Čerpání služeb obce</p>
          </div>
          <div className="flex gap-2">
            <Button size="sm" variant={period === 'current' ? 'default' : 'outline'} onClick={() => setPeriod('current')}>
              Tento rok
            </Button>
            <Button size="sm" variant={period === 'previous' ? 'default' : 'outline'} onClick={() => setPeriod('previous')}>
              Minulý rok
            </Button>
          </div>
        </div>
        {failed ? (
          <p className="text-sm text-muted-foreground">Čerpání se nepodařilo načíst.</p>
        ) : !usage ? (
          <p className="text-sm text-muted-foreground">Načítám…</p>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              Licenční období {date(usage.periodStart)} – {lastDay(usage.periodEnd)}. SMS, načítání akcí a e-maily používají
              admini obce i schválení pořadatelé — SMS a kredit na AI čerpají všichni ze stejného balíčku obce.
            </p>
            <Summary usage={usage} />
            <UsageChart usage={usage} />
            {usage.rows.length === 0 ? (
              <p className="text-sm text-muted-foreground">Zatím nikdo nic nečerpal.</p>
            ) : (
              <WhoTable usage={usage} />
            )}
            <Details usage={usage} />
            <Button asChild variant="outline" size="sm">
              <a href={csvHref} download>
                <Download className="h-4 w-4 mr-1" /> Stáhnout CSV (pro vyúčtování pořadatelům)
              </a>
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  )
}
