'use client'

import Link from 'next/link'
import { useEffect, useState, type ReactNode } from 'react'
import { toast } from 'sonner'

import { Loading } from '@/components/Loading'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { PayloadApiError } from '@/integrations/payload/client'
import { acceptOrganizerTerms, hasOrganizerTerms } from '@/integrations/payload/queries'

export type OrganizerTermsValue = { terms: boolean; adult: boolean }

const link = 'text-primary underline-offset-2 hover:underline'

/** The two things an organizer confirms (lib/legal-acceptance). */
export function OrganizerTermsFields({
  value,
  onChange,
  disabled,
}: {
  value: OrganizerTermsValue
  onChange: (value: OrganizerTermsValue) => void
  disabled?: boolean
}) {
  return (
    <div className="space-y-3">
      <label htmlFor="organizer-terms" className="flex cursor-pointer items-start gap-3 text-sm">
        <Checkbox
          id="organizer-terms"
          checked={value.terms}
          onCheckedChange={(checked) => onChange({ ...value, terms: checked === true })}
          disabled={disabled}
          className="mt-0.5"
        />
        <span>
          Přijímám{' '}
          <Link href="/podminky" target="_blank" className={link}>
            Podmínky užívání
          </Link>{' '}
          včetně části pro pořadatele a{' '}
          <Link href="/zpracovatelske-podminky" target="_blank" className={link}>
            Zpracovatelské podmínky
          </Link>
          .
        </span>
      </label>
      <label htmlFor="organizer-adult" className="flex cursor-pointer items-start gap-3 text-sm">
        <Checkbox
          id="organizer-adult"
          checked={value.adult}
          onCheckedChange={(checked) => onChange({ ...value, adult: checked === true })}
          disabled={disabled}
          className="mt-0.5"
        />
        <span>Je mi alespoň 18 let.</span>
      </label>
    </div>
  )
}

/**
 * Stands before the event form for an organizer who hasn't accepted the organizers' terms yet — one
 * the obec appointed without a request, or from before the terms. The server refuses the event
 * without them either way (Events requireOrganizerTerms). `required` is off for the obec's admins.
 */
export function OrganizerTermsGate({ required, children }: { required: boolean; children: ReactNode }) {
  const [accepted, setAccepted] = useState<boolean | null>(null)
  const [value, setValue] = useState<OrganizerTermsValue>({ terms: false, adult: false })
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!required) return
    hasOrganizerTerms()
      .then(setAccepted)
      // Can't tell — ask; accepting twice does nothing.
      .catch(() => setAccepted(false))
  }, [required])

  if (!required || accepted) return children
  if (accepted === null) return <Loading />

  const accept = async () => {
    setSaving(true)
    try {
      await acceptOrganizerTerms()
      setAccepted(true)
    } catch (error) {
      toast.error(error instanceof PayloadApiError && error.status < 500 ? error.message : 'Podmínky se nepodařilo uložit.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card className="mt-4">
      <CardContent className="space-y-4 p-5">
        <div>
          <h2 className="text-lg font-extrabold">Než založíte první akci</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Jako pořadatel pracujete s údaji přihlášených lidí. Potvrzení vám pošleme e-mailem.
          </p>
        </div>
        <OrganizerTermsFields value={value} onChange={setValue} disabled={saving} />
        <Button className="h-11 w-full" onClick={accept} disabled={saving || !value.terms || !value.adult}>
          Potvrdit a pokračovat
        </Button>
      </CardContent>
    </Card>
  )
}
