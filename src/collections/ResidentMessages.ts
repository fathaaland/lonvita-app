import type { CollectionConfig } from 'payload'

import { RESIDENT_MESSAGE_MAX_LENGTH, RESIDENT_MESSAGE_TITLE_MAX_LENGTH } from '@/lib/residents/limits'

import { isPlatformOrMunicipalityAdmin } from './access/shared'

/**
 * What the obec wrote to all its residents (lib/residents/message). Written only through
 * POST /api/municipalities/:id/messages, never the REST API; read by the obec's admins. Goes with the
 * obec (Municipalities deleteMunicipalityData).
 */
export const ResidentMessages: CollectionConfig = {
  slug: 'resident-messages',
  labels: { singular: 'Resident Message', plural: 'Resident Messages' },
  admin: {
    useAsTitle: 'title',
    defaultColumns: ['createdAt', 'municipality', 'title', 'recipients', 'sentAt'],
  },
  defaultSort: '-createdAt',
  access: {
    read: isPlatformOrMunicipalityAdmin(),
    create: () => false,
    update: () => false,
    delete: () => false,
  },
  fields: [
    { name: 'municipality', type: 'relationship', relationTo: 'municipalities', required: true, index: true },
    // Empty once that account is deleted.
    { name: 'sentBy', type: 'relationship', relationTo: 'users' },
    { name: 'title', type: 'text', required: true, maxLength: RESIDENT_MESSAGE_TITLE_MAX_LENGTH },
    { name: 'message', type: 'textarea', required: true, maxLength: RESIDENT_MESSAGE_MAX_LENGTH },
    // Both filled in by the worker once it went out.
    { name: 'recipients', type: 'number', min: 0 },
    { name: 'sentAt', type: 'date' },
  ],
  timestamps: true,
}
