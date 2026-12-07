'use client'

import { Suspense, useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'

import { RequireAuth } from '@/components/RequireAuth'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { enableMfa, getMfaStatus, PayloadApiError, startMfaSetup, type MfaStatus } from '@/integrations/payload/client'
import { getSafeRedirectPath } from '@/lib/auth/redirect'

/**
 * Setting up the second factor of a platform admin (lib/auth/admin-mfa): scan the QR code, confirm
 * with a code, keep the recovery codes. Until it's done the account has no platform rights, so
 * /superadmin sends it here. Also where a new phone replaces the old one.
 */
function Setup() {
  const searchParams = useSearchParams()
  const next = getSafeRedirectPath(searchParams.get('next'), '/superadmin')
  const [status, setStatus] = useState<MfaStatus | null>(null)
  const [setup, setSetup] = useState<{ secret: string; qrSvg: string; uri: string } | null>(null)
  const [code, setCode] = useState('')
  const [currentCode, setCurrentCode] = useState('')
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null)
  const [saved, setSaved] = useState(false)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    getMfaStatus()
      .then(setStatus)
      .catch(() => setStatus({ admin: false, enabled: false, recoveryCodesLeft: 0 }))
  }, [])

  const fail = (error: unknown) =>
    toast.error(error instanceof PayloadApiError ? error.message : 'Něco se nepovedlo. Zkuste to znovu.')

  const begin = async () => {
    setLoading(true)
    try {
      setSetup(await startMfaSetup(status?.enabled ? currentCode.trim() : undefined))
      setCurrentCode('')
    } catch (error) {
      fail(error)
    } finally {
      setLoading(false)
    }
  }

  const confirm = async (event: React.FormEvent) => {
    event.preventDefault()
    setLoading(true)
    try {
      const result = await enableMfa(code.trim())
      setRecoveryCodes(result.recoveryCodes)
      setSetup(null)
    } catch (error) {
      fail(error)
      setCode('')
    } finally {
      setLoading(false)
    }
  }

  const download = () => {
    const text = `Lonvita — záložní kódy pro dvoufázové ověření\nKaždý kód platí jednou.\n\n${recoveryCodes!.join('\n')}\n`
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }))
    const link = Object.assign(document.createElement('a'), { href: url, download: 'lonvita-zalozni-kody.txt' })
    link.click()
    URL.revokeObjectURL(url)
  }

  if (!status) return null

  if (!status.admin) {
    return <p className="text-sm text-muted-foreground">Dvoufázové ověření se nastavuje jen u účtu správce platformy.</p>
  }

  if (recoveryCodes) {
    return (
      <div className="space-y-5">
        <h1 className="text-[1.75rem] font-bold leading-tight">Ověření je zapnuté</h1>
        <p className="text-sm leading-relaxed text-muted-foreground">
          Uložte si tyto záložní kódy mimo telefon (třeba do správce hesel). Když telefon ztratíte, přihlásíte se
          jedním z nich. Každý platí jen jednou a znovu už je neuvidíte.
        </p>
        <ul className="grid grid-cols-2 gap-2 rounded-lg border bg-muted/40 p-4 font-mono text-sm">
          {recoveryCodes.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={download}>
            Stáhnout jako soubor
          </Button>
          <Button type="button" variant="outline" onClick={() => navigator.clipboard.writeText(recoveryCodes.join('\n')).then(() => toast.success('Zkopírováno.'))}>
            Zkopírovat
          </Button>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={saved} onCheckedChange={(v) => setSaved(v === true)} />
          Kódy mám bezpečně uložené
        </label>
        <Button className="h-12 w-full text-base" disabled={!saved} onClick={() => (window.location.href = next)}>
          Pokračovat
        </Button>
      </div>
    )
  }

  if (setup) {
    return (
      <form onSubmit={confirm} className="space-y-5">
        <h1 className="text-[1.75rem] font-bold leading-tight">Naskenujte QR kód</h1>
        <p className="text-sm leading-relaxed text-muted-foreground">
          V ověřovací aplikaci (Google Authenticator, Microsoft Authenticator, 1Password…) přidejte nový účet a
          naskenujte kód. Bez kamery zadejte klíč ručně.
        </p>
        {/* Our own server's SVG (qrcode), not user content. */}
        <div className="mx-auto w-56 rounded-lg bg-white p-2" dangerouslySetInnerHTML={{ __html: setup.qrSvg }} />
        <p className="break-all text-center font-mono text-xs text-muted-foreground">{setup.secret.match(/.{1,4}/g)?.join(' ')}</p>
        <div className="space-y-1.5">
          <Label htmlFor="mfa-new-code" className="text-base">
            Kód z aplikace
          </Label>
          <Input
            id="mfa-new-code"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder="123456"
            maxLength={6}
            className="h-12 text-base tracking-widest"
          />
        </div>
        <Button type="submit" disabled={loading || code.trim().length !== 6} className="h-12 w-full text-base">
          {loading ? 'Ověřuji…' : 'Zapnout ověření'}
        </Button>
      </form>
    )
  }

  return (
    <div className="space-y-5">
      <ShieldCheck className="h-8 w-8 text-primary" aria-hidden />
      <h1 className="text-[1.75rem] font-bold leading-tight tracking-[-0.01em]">Dvoufázové ověření</h1>
      {status.enabled ? (
        <>
          <p className="text-sm leading-relaxed text-muted-foreground">
            Ověření je zapnuté. Záložních kódů zbývá: {status.recoveryCodesLeft}. Pro nový telefon (nebo nové záložní
            kódy) zadejte kód ze současné aplikace.
          </p>
          <Input
            value={currentCode}
            onChange={(e) => setCurrentCode(e.target.value)}
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder="Kód ze současné aplikace"
            maxLength={20}
            className="h-12 text-base"
            aria-label="Kód ze současné aplikace"
          />
          <Button onClick={begin} disabled={loading || !currentCode.trim()} className="h-12 w-full text-base">
            Nastavit nový telefon
          </Button>
        </>
      ) : (
        <>
          <p className="text-sm leading-relaxed text-muted-foreground">
            Účet správce platformy otevírá data všech obcí, proto ho kromě hesla chrání i kód z telefonu. Dokud ho
            nenastavíte, nemá účet žádná oprávnění správce.
          </p>
          <Button onClick={begin} disabled={loading} className="h-12 w-full text-base">
            Nastavit ověření
          </Button>
        </>
      )}
    </div>
  )
}

export default function MfaSetupPage() {
  return (
    <RequireAuth>
      <div className="w-full px-4 py-10 lg:px-0">
        <Suspense fallback={null}>
          <Setup />
        </Suspense>
      </div>
    </RequireAuth>
  )
}
