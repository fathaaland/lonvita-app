'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useQuery } from '@tanstack/react-query'
import { ExternalLink } from 'lucide-react'
import { RequireAuth, RequireRole } from '@/components/RequireAuth'
import { PageHeader } from '@/components/PageHeader'
import { Loading } from '@/components/Loading'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { Switch } from '@/components/ui/switch'
import { getImportProblems, type ImportProblemRow } from '@/integrations/payload/billing-queries'
import { queryKeys } from '@/lib/query/keys'

/** What the error codes of ImportRuns (lib/import/fetch, ai, usage, pipeline) mean, in short. */
const CODE_LABELS: Record<string, string> = {
  truncated: 'odpověď AI useknutá',
  token_cap: 'strop tokenů běhu',
  failed: 'AI selhala',
  refused: 'AI odmítla',
  misconfigured: 'AI mimo provoz',
  robots_disallowed: 'robots.txt zakazuje',
  robots_unavailable: 'robots.txt nedostupný',
  http_error: 'chyba webu (HTTP)',
  timeout: 'web neodpověděl',
  network: 'web nedostupný',
  too_large: 'stránka moc velká',
  unsupported_type: 'nepodporovaný obsah',
  blocked_address: 'zakázaná adresa',
  invalid_url: 'neplatná adresa',
  suspended: 'obec pozastavena',
  disabled: 'AI vypnutá',
  not_subscribed: 'bez balíčku',
  unpriced: 'model bez ceny',
  ImportReadError: 'nejde přečíst',
  unknown: 'neznámá chyba',
}

const FORMAT_LABELS: Record<string, string> = {
  ical: 'iCal',
  jsonld: 'schema.org',
  api: 'API webu',
  html: 'stránka (AI)',
  feed: 'RSS (AI)',
  pdf: 'PDF (AI)',
  image: 'obrázek (AI)',
}

const when = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString('cs-CZ', {
        timeZone: 'Europe/Prague',
        dateStyle: 'short',
        timeStyle: 'short',
      })
    : '—'

const hasProblem = (r: ImportProblemRow) => r.consecutiveFailures > 0 || r.failedRuns > 0

function Row({ row }: { row: ImportProblemRow }) {
  return (
    <div className="grid gap-2 border-b py-3 last:border-0 md:grid-cols-[2fr_1fr_1fr_2fr]">
      <div className="min-w-0 space-y-1">
        <div className="flex items-center gap-2">
          <a
            href={row.url}
            target="_blank"
            rel="noopener noreferrer"
            className="truncate font-medium hover:underline"
          >
            {row.label}
          </a>
          <ExternalLink className="h-3 w-3 shrink-0 text-muted-foreground" />
          {!row.enabled && <Badge variant="secondary">vypnutý</Badge>}
        </div>
        <p className="text-xs text-muted-foreground">
          {row.municipalityId ? (
            <Link href={`/superadmin/obce/${row.municipalityId}`} className="hover:underline">
              {row.municipalityName ?? `obec #${row.municipalityId}`}
            </Link>
          ) : (
            '—'
          )}
          {row.format ? ` · ${FORMAT_LABELS[row.format] ?? row.format}` : ''}
        </p>
      </div>
      <div className="text-xs">
        <p>Naposledy: {when(row.lastRunAt)}</p>
        <p className="text-muted-foreground">Úspěch: {when(row.lastSuccessAt)}</p>
      </div>
      <div className="text-xs">
        <p>
          Běhy {row.runs} · selhalo {row.failedRuns}
          {row.consecutiveFailures > 0 && (
            <span className="text-destructive"> · {row.consecutiveFailures}× v řadě</span>
          )}
        </p>
        <p className="text-muted-foreground">
          Nalezeno {row.found} · nových {row.created} · ${row.costUsd.toFixed(2)}
        </p>
      </div>
      <div className="min-w-0 space-y-1 text-xs">
        <div className="flex flex-wrap gap-1">
          {Object.entries(row.errorCodes).map(([code, count]) => (
            <Badge key={code} variant="outline" className="font-normal">
              {CODE_LABELS[code] ?? code} ×{count}
            </Badge>
          ))}
        </div>
        {row.lastError && <p className="break-words text-muted-foreground">{row.lastError}</p>}
      </div>
    </div>
  )
}

/**
 * Event sources across the platform and how their reads went over the last 30 days — what failed and
 * why (cut-off AI answers, the run's token cap, robots.txt, the web down), what each cost — the ones
 * with a problem first, to tune them.
 */
function ImportProblemsContent() {
  const [onlyProblems, setOnlyProblems] = useState(true)
  const { data, isPending, isError } = useQuery({
    queryKey: queryKeys.platform.importProblems,
    queryFn: getImportProblems,
  })
  const rows = useMemo(
    () => (data ? (onlyProblems ? data.rows.filter(hasProblem) : data.rows) : []),
    [data, onlyProblems],
  )

  return (
    <>
      <PageHeader
        title="Zdroje akcí"
        subtitle={`Čtení za posledních ${data?.days ?? 30} dní`}
        back
      />
      <div className="px-4 py-5 space-y-4 max-w-6xl">
        <Card>
          <CardContent className="space-y-3 p-4">
            <label className="flex items-center gap-2 text-sm">
              <Switch checked={onlyProblems} onCheckedChange={setOnlyProblems} />
              Jen zdroje s problémem
            </label>
            {isPending ? (
              <Loading />
            ) : isError ? (
              <p className="text-sm text-destructive">Přehled se nepodařilo načíst.</p>
            ) : rows.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {onlyProblems ? 'Žádný zdroj teď problém nemá.' : 'Žádné zdroje.'}
              </p>
            ) : (
              <div>
                {rows.map((row) => (
                  <Row key={row.sourceId} row={row} />
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </>
  )
}

export default function ImportProblemsPage() {
  return (
    <RequireAuth>
      <RequireRole role="superadmin">
        <ImportProblemsContent />
      </RequireRole>
    </RequireAuth>
  )
}
