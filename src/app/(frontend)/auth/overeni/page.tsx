'use client'

import { Suspense, useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { MFA_CHALLENGE_STORAGE_KEY, PayloadApiError, verifySecondFactor } from '@/integrations/payload/client'
import { getSafeRedirectPath } from '@/lib/auth/redirect'

/**
 * The second step of a platform admin's sign-in (lib/auth/admin-mfa): the code from the
 * authenticator app, or one of the recovery codes. The challenge is in sessionStorage after a
 * password login, in a cookie after Google.
 */
function SecondFactor() {
  const searchParams = useSearchParams()
  const next = getSafeRedirectPath(searchParams.get('next'), '/superadmin')
  const [code, setCode] = useState('')
  const [recovery, setRecovery] = useState(false)
  const [loading, setLoading] = useState(false)
  const [expired, setExpired] = useState(false)

  useEffect(() => {
    document.getElementById('mfa-code')?.focus()
  }, [recovery])

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!code.trim()) return
    setLoading(true)
    try {
      const result = await verifySecondFactor(code.trim(), sessionStorage.getItem(MFA_CHALLENGE_STORAGE_KEY))
      sessionStorage.removeItem(MFA_CHALLENGE_STORAGE_KEY)
      if (result.usedRecoveryCode) {
        toast.warning(
          result.recoveryCodesLeft > 0
            ? `Použili jste záložní kód. Zbývá jich ${result.recoveryCodesLeft}.`
            : 'Použili jste poslední záložní kód. Nastavte si ověření znovu.',
        )
      }
      // Full reload: AuthContext picks the new session up.
      window.location.href = result.usedRecoveryCode && result.recoveryCodesLeft <= 2 ? '/auth/dvoufazove-overeni' : next
    } catch (error) {
      if (error instanceof PayloadApiError && error.status === 401) {
        sessionStorage.removeItem(MFA_CHALLENGE_STORAGE_KEY)
        setExpired(true)
      } else {
        toast.error(error instanceof PayloadApiError ? error.message : 'Ověření se nepodařilo. Zkuste to znovu.')
      }
      setCode('')
      setLoading(false)
    }
  }

  if (expired) {
    return (
      <div className="space-y-4">
        <h1 className="text-[1.75rem] font-bold leading-tight">Přihlášení vypršelo</h1>
        <p className="text-sm text-muted-foreground">Kód je potřeba zadat do 5 minut od zadání hesla. Přihlaste se prosím znovu.</p>
        <Button asChild className="h-12 w-full text-base">
          <a href={`/auth?redirect=${encodeURIComponent(next)}`}>Přihlásit se</a>
        </Button>
      </div>
    )
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <div className="space-y-1.5">
        <ShieldCheck className="h-8 w-8 text-primary" aria-hidden />
        <h1 className="text-[1.75rem] font-bold leading-tight tracking-[-0.01em]">Dvoufázové ověření</h1>
        <p className="text-sm leading-relaxed text-muted-foreground">
          {recovery
            ? 'Zadejte jeden ze záložních kódů, které jste si uložili při nastavení. Každý platí jen jednou.'
            : 'Zadejte šestimístný kód z ověřovací aplikace v telefonu.'}
        </p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="mfa-code" className="text-base">
          {recovery ? 'Záložní kód' : 'Kód z aplikace'}
        </Label>
        <Input
          id="mfa-code"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          inputMode={recovery ? 'text' : 'numeric'}
          autoComplete="one-time-code"
          placeholder={recovery ? 'xxxx-xxxx-xxxx' : '123456'}
          maxLength={recovery ? 20 : 6}
          className="h-12 text-base tracking-widest"
        />
      </div>
      <Button type="submit" disabled={loading || !code.trim()} className="h-12 w-full text-base">
        {loading ? 'Ověřuji…' : 'Ověřit a přihlásit'}
      </Button>
      <button
        type="button"
        onClick={() => {
          setRecovery(!recovery)
          setCode('')
        }}
        className="text-sm font-semibold text-primary underline-offset-4 hover:underline"
      >
        {recovery ? 'Zadat kód z aplikace' : 'Nemám telefon u sebe — použít záložní kód'}
      </button>
    </form>
  )
}

export default function SecondFactorPage() {
  return (
    <div className="w-full px-4 py-10 lg:px-0">
      <Suspense fallback={null}>
        <SecondFactor />
      </Suspense>
    </div>
  )
}
