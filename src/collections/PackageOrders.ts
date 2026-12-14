import type { CollectionConfig } from 'payload'

import { PACKAGE_KEYS, PACKAGE_LABELS } from '@/lib/billing/catalog'

const packageOptions = PACKAGE_KEYS.map((k) => ({ label: PACKAGE_LABELS[k], value: k }))

/**
 * What an obec asked to buy on top of its packages within the licence year (lib/billing/package-orders):
 * a bigger SMS or scraping package (the price difference of the two, the bigger quota at once for the
 * whole year), or more AI credit (BillingSettings.scrapingRunsTopup, for this licence year only).
 * Asked by the obec's admin, confirmed or rejected by the platform — the confirmation applies it and is
 * what the platform invoices from. Written only through the routes, never the REST API.
 */
export const PackageOrders: CollectionConfig = {
  slug: 'package-orders',
  labels: { singular: 'Package Order', plural: 'Package Orders' },
  admin: {
    defaultColumns: ['createdAt', 'municipality', 'service', 'kind', 'status', 'priceCzk'],
  },
  defaultSort: '-createdAt',
  access: {
    read: ({ req: { user } }) => user?.role === 'admin',
    create: () => false,
    update: () => false,
    delete: () => false,
  },
  fields: [
    // Empty once the obec is deleted (its orders are erased with it — status-step eraseObecLeftovers).
    { name: 'municipality', type: 'relationship', relationTo: 'municipalities', index: true },
    {
      name: 'service',
      type: 'select',
      required: true,
      options: [
        { label: 'SMS', value: 'sms' },
        { label: 'Načítání akcí', value: 'scraping' },
      ],
    },
    {
      // `upgrade` — a bigger package; `runs_topup` — more AI credit this licence year (scraping only).
      name: 'kind',
      type: 'select',
      required: true,
      options: [
        { label: 'Vyšší balíček', value: 'upgrade' },
        { label: 'Kredit navíc na AI', value: 'runs_topup' },
      ],
    },
    { name: 'fromPackage', type: 'select', options: packageOptions },
    { name: 'toPackage', type: 'select', options: packageOptions },
    // The AI credit (USD) a top-up adds — fixed when it was asked, like the price.
    { name: 'creditUsd', type: 'number', min: 0 },
    // Reads a top-up used to add — unused; dropped by a later migration.
    { name: 'runs', type: 'number', min: 0, admin: { hidden: true } },
    // What the obec pays for it, Kč without VAT — fixed when it was asked.
    { name: 'priceCzk', type: 'number', min: 0, required: true },
    // The licence year (LicencePeriod.key) it was asked in — a top-up counts in it alone.
    { name: 'periodKey', type: 'text', required: true, index: true },
    {
      name: 'status',
      type: 'select',
      required: true,
      defaultValue: 'requested',
      index: true,
      options: [
        { label: 'Čeká na potvrzení', value: 'requested' },
        { label: 'Potvrzeno', value: 'confirmed' },
        { label: 'Zamítnuto', value: 'rejected' },
        { label: 'Zrušeno', value: 'cancelled' },
      ],
    },
    { name: 'requestedBy', type: 'relationship', relationTo: 'users' },
    { name: 'decidedBy', type: 'relationship', relationTo: 'users' },
    { name: 'decidedAt', type: 'date' },
    { name: 'decisionNote', type: 'text' },
  ],
}
