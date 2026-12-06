import type { GlobalAfterChangeHook, GlobalConfig } from 'payload'

import { writeAuditLog } from '@/collections/shared/auditLog'

const platformAdmin = ({ req }: { req: { user?: { role?: string | null } | null } }) =>
  req.user?.role === 'admin'

const SWITCHES = ['smsPaused', 'importsPaused', 'tipsDigestPaused'] as const

const relationIds = (value: unknown): number[] =>
  Array.isArray(value)
    ? value.map((item) => Number(typeof item === 'object' && item !== null ? (item as { id: unknown }).id : item)).filter((id) => Number.isInteger(id) && id > 0)
    : []

/** Flipping a switch is a change of how the whole platform runs — on the record. */
const auditChange: GlobalAfterChangeHook = ({ doc, previousDoc, req }) => {
  if (!req.user) return doc
  writeAuditLog(req.payload, {
    action: 'operational-switches.update',
    actor: Number(req.user.id),
    targetCollection: 'operational-switches',
    targetId: 'global',
    metadata: {
      before: Object.fromEntries(SWITCHES.map((key) => [key, previousDoc?.[key] ?? null])),
      after: Object.fromEntries(SWITCHES.map((key) => [key, doc?.[key] ?? null])),
      registrationsPausedEvents: { before: relationIds(previousDoc?.registrationsPausedEvents), after: relationIds(doc?.registrationsPausedEvents) },
    },
    source: req,
  })
  return doc
}

/**
 * Levers for a rush or an incident, pulled in the admin without a deploy (lib/operational-switches).
 * Each one holds work back rather than dropping it, so turning it off again is the whole recovery.
 * The processes see a change within OPERATIONAL_SWITCHES_TTL_MS.
 */
export const OperationalSwitches: GlobalConfig = {
  slug: 'operational-switches',
  label: 'Provozní vypínače',
  access: { read: platformAdmin, update: platformAdmin },
  hooks: { afterChange: [auditChange] },
  fields: [
    {
      name: 'smsPaused',
      type: 'checkbox',
      defaultValue: false,
      label: 'Pozastavit odesílání SMS',
      admin: {
        description:
          'SMS zůstanou ve frontě a odejdou po vypnutí (BulkGate má výpadek, nebo neočekávaná útrata). Nic se neztratí.',
      },
    },
    {
      name: 'importsPaused',
      type: 'checkbox',
      defaultValue: false,
      label: 'Pozastavit import akcí',
      admin: {
        description:
          'Plánované kontroly zdrojů se přeskočí a nové ruční importy se odmítnou. Uvolní worker a databázi při špičce.',
      },
    },
    {
      name: 'tipsDigestPaused',
      type: 'checkbox',
      defaultValue: false,
      label: 'Pozastavit e-maily „Novinky a tipy na akce“',
      admin: {
        description: 'Čtvrteční rozesílka se přeskočí; lidé ji dostanou v dalším běhu.',
      },
    },
    {
      name: 'registrationsPausedEvents',
      type: 'relationship',
      relationTo: 'events',
      hasMany: true,
      label: 'Pozastavit přihlašování na tyto akce',
      admin: {
        description:
          'Nové přihlášky na vybrané akce se odmítnou s hláškou, ať to lidé zkusí za chvíli (zahlcená akce, podezřelá vlna). Existující přihlášky zůstávají, rušit jde dál.',
      },
    },
  ],
}
