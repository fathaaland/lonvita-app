'use client'

import { MailWarning } from 'lucide-react'

import { useAuth } from '@/contexts/AuthContext'
import { LEGAL_ENTITY } from '@/lib/legal'

/** On every page while our e-mails don't reach the signed-in person (lib/email/deliverability) — they
 * would otherwise wait for a cancellation that never comes. The address can't be changed in the app,
 * so the way out is to write to us. */
export function EmailUndeliverableNotice() {
  const { user } = useAuth()
  if (!user?.emailUndeliverableAt) return null

  return (
    <div className="px-4 pt-4 sm:px-0">
      <div role="status" className="flex items-start gap-3 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm">
        <MailWarning className="h-5 w-5 shrink-0 text-destructive" aria-hidden />
        <p className="min-w-0">
          <strong>E-maily vám teď nechodí.</strong> Adresa{' '}
          <span className="font-medium [overflow-wrap:anywhere]">{user.email}</span> možná není správně, nebo některá naše zpráva
          skončila označená jako spam. Změny akcí zatím sledujte v aplikaci a napište nám na{' '}
          <a href={`mailto:${LEGAL_ENTITY.privacyEmail}`} className="font-medium underline">
            {LEGAL_ENTITY.privacyEmail}
          </a>
          , napravíme to.
        </p>
      </div>
    </div>
  )
}
