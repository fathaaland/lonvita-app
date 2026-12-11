import type { CollectionConfig } from 'payload'

/**
 * E-mails sent about an obec's events — one row per send (a single e-mail or a batch of up to a
 * hundred), against the obec of the event and the organization that runs it (lib/usage/email-usage).
 * What the obec's overview shows of who mails how much; e-mails are in the licence, nothing is
 * limited by it. No address nor text kept — the count is what matters. Written by the worker after
 * Resend took the e-mails, never through the API.
 */
export const EmailUsage: CollectionConfig = {
  slug: 'email-usage',
  labels: { singular: 'E-mail Usage', plural: 'E-mail Usage' },
  admin: {
    defaultColumns: ['createdAt', 'municipality', 'organization', 'kind', 'recipients'],
  },
  defaultSort: '-createdAt',
  access: {
    read: ({ req: { user } }) => user?.role === 'admin',
    create: () => false,
    update: () => false,
    delete: () => false,
  },
  fields: [
    // Empty once the obec is deleted (it is erased with it — status-step eraseObecLeftovers).
    { name: 'municipality', type: 'relationship', relationTo: 'municipalities', index: true },
    // Whose event it was — the obec's own organization or an organizer's.
    { name: 'organization', type: 'relationship', relationTo: 'organizations', index: true },
    // The event it was about — a number, not a relation: the row outlives the event.
    { name: 'eventId', type: 'number' },
    {
      name: 'kind',
      type: 'select',
      required: true,
      options: [
        { label: 'Zrušení akce', value: 'cancellation' },
        { label: 'Změna akce', value: 'change' },
        { label: 'Zpráva pořadatele', value: 'message' },
        { label: 'Připomínka', value: 'reminder' },
        { label: 'Žádost o hodnocení', value: 'feedback' },
      ],
    },
    // How many people the send reached.
    { name: 'recipients', type: 'number', required: true, min: 0 },
    // One send counted once — a retried job writes nothing again.
    { name: 'dedupKey', type: 'text', unique: true, index: true },
  ],
}
