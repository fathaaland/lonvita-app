import type { Payload } from 'payload'

import { ORGANIZER_ACCEPTANCES } from '@/lib/legal-acceptance'

/** Puts the organizers' terms on record for test users, as POST /api/account/organizer-terms does. */
export const acceptOrganizerTerms = async (payload: Payload, ...userIds: number[]): Promise<void> => {
  for (const user of userIds) {
    for (const { type, version } of ORGANIZER_ACCEPTANCES) {
      await payload.create({
        collection: 'consents',
        data: { user, type, version, grantedAt: new Date().toISOString() },
        overrideAccess: true,
      })
    }
  }
}
