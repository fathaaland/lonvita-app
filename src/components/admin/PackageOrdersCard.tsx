'use client'

import { useCallback, useEffect, useState } from 'react'
import { ShoppingCart } from 'lucide-react'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { cancelPackageOrder, decidePackageOrder, getPackageOrders, requestPackageOrder } from '@/integrations/payload/queries'
import type { OrderOffer, PackageOrderView } from '@/lib/billing/package-orders'

const czk = (value: number) => `${value.toLocaleString('cs-CZ')} Kč bez DPH`
const date = (iso: string) => new Date(iso).toLocaleDateString('cs-CZ', { timeZone: 'Europe/Prague' })

const STATUS: Record<string, { label: string; variant: 'default' | 'secondary' | 'outline' | 'destructive' }> = {
  requested: { label: 'Čeká na potvrzení', variant: 'secondary' },
  confirmed: { label: 'Potvrzeno', variant: 'default' },
  rejected: { label: 'Zamítnuto', variant: 'destructive' },
  cancelled: { label: 'Zrušeno', variant: 'outline' },
}

const errorText = (error: unknown) => (error instanceof Error && error.message ? error.message : 'Nepodařilo se to.')

/**
 * Buying more within the licence year (lib/billing/package-orders): the obec's admin orders a bigger
 * SMS or scraping package, or more reads; the platform confirms (it applies at once, the invoice
 * follows) or rejects. `platform` — the superadmin's view of the obec: confirm and reject instead of
 * ordering.
 */
export function PackageOrdersCard({
  municipalityId,
  platform = false,
  onChanged,
}: {
  municipalityId: string
  platform?: boolean
  onChanged?: () => void
}) {
  const [offers, setOffers] = useState<OrderOffer[] | null>(null)
  const [orders, setOrders] = useState<PackageOrderView[]>([])
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  const load = useCallback(() => {
    getPackageOrders(municipalityId)
      .then((r) => {
        setOffers(r.offers)
        setOrders(r.orders)
        setFailed(false)
      })
      .catch(() => setFailed(true))
  }, [municipalityId])
  useEffect(load, [load])

  const run = async (action: () => Promise<void>, done: string) => {
    setBusy(true)
    try {
      await action()
      toast.success(done)
      load()
      onChanged?.()
    } catch (error) {
      toast.error(errorText(error))
    } finally {
      setBusy(false)
    }
  }

  const open = orders.filter((o) => o.status === 'requested')
  const openKeys = new Set(open.map((o) => `${o.service}-${o.kind}`))

  if (failed) return null
  return (
    <Card>
      <CardContent className="p-4 space-y-4">
        <div className="flex items-center gap-2">
          <ShoppingCart className="h-5 w-5 text-primary" />
          <p className="font-bold">{platform ? 'Objednávky balíčků' : 'Navýšit balíček'}</p>
        </div>

        {!platform && (
          <>
            <p className="text-sm text-muted-foreground">
              Když obci nebudou stačit SMS nebo načtení akcí, objednejte vyšší balíček nebo načtení navíc. Vyšší balíček platí
              hned na celý licenční rok (doplácí se rozdíl ročních cen) a zůstává i v dalších letech; načtení navíc platí jen do
              konce licenčního roku. Po potvrzení provozovatelem se navýšení projeví ihned, fakturu pošleme zvlášť.
            </p>
            {offers === null ? (
              <p className="text-sm text-muted-foreground">Načítám…</p>
            ) : offers.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Teď není co navýšit — obec má nejvyšší balíčky, nebo služby nemá objednané (zapne je provozovatel Lonvity).
              </p>
            ) : (
              <ul className="divide-y divide-border">
                {offers.map((o) => {
                  const waiting = openKeys.has(`${o.service}-${o.kind}`)
                  return (
                    <li
                      key={`${o.service}-${o.kind}-${o.toPackage ?? ''}`}
                      className="py-2 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold">{o.label}</p>
                        <p className="text-xs text-muted-foreground tabular-nums">
                          {o.kind === 'upgrade' ? 'Doplatek ' : 'Cena '}
                          {czk(o.priceCzk)}
                        </p>
                      </div>
                      <Button
                        size="sm"
                        disabled={busy || waiting}
                        onClick={() =>
                          window.confirm(`Objednat: ${o.label} za ${czk(o.priceCzk)}?`) &&
                          run(
                            () =>
                              requestPackageOrder(municipalityId, { service: o.service, kind: o.kind, toPackage: o.toPackage }),
                            'Objednávka odeslána — po potvrzení se navýšení projeví hned.',
                          )
                        }
                      >
                        {waiting ? 'Čeká na potvrzení' : 'Objednat'}
                      </Button>
                    </li>
                  )
                })}
              </ul>
            )}
          </>
        )}

        {orders.length > 0 && (
          <div className="space-y-1">
            <p className="text-sm font-semibold">{platform ? 'Objednávky obce' : 'Vaše objednávky'}</p>
            <ul className="divide-y divide-border">
              {orders.map((o) => (
                <li key={o.id} className="py-2 space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm">
                      {o.label} · <span className="tabular-nums">{czk(o.priceCzk)}</span>
                    </p>
                    <Badge variant={STATUS[o.status]?.variant ?? 'outline'}>{STATUS[o.status]?.label ?? o.status}</Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Objednáno {date(o.createdAt)}
                    {o.decidedAt && ` · vyřízeno ${date(o.decidedAt)}`}
                    {o.decisionNote && ` · ${o.decisionNote}`}
                  </p>
                  {o.status === 'requested' && (
                    <div className="flex gap-2">
                      {platform ? (
                        <>
                          <Button
                            size="sm"
                            disabled={busy}
                            onClick={() =>
                              window.confirm(
                                `Potvrdit a hned navýšit: ${o.label}? Fakturu ${czk(o.priceCzk)} vystavte zvlášť.`,
                              ) && run(() => decidePackageOrder(o.id, 'confirm'), 'Objednávka potvrzena, navýšení platí.')
                            }
                          >
                            Potvrdit
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={() => {
                              const note = window.prompt('Důvod zamítnutí (uvidí ho obec):')
                              if (note !== null) run(() => decidePackageOrder(o.id, 'reject', note), 'Objednávka zamítnuta.')
                            }}
                          >
                            Zamítnout
                          </Button>
                        </>
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => run(() => cancelPackageOrder(municipalityId, o.id), 'Objednávka zrušena.')}
                        >
                          Zrušit objednávku
                        </Button>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
