import { isReadOnly } from '@/lib/billing/status'
import { logger } from '@/lib/logger'
import { deliverResidentMessage } from '@/lib/residents/message'
import { requiredRelationNumber } from '@/lib/relations'

import { getWorkerPayload } from '../runtime/payload'
import { isFromBeforeRecord } from '../runtime/stale-job'

import type { ResidentMessageJobData, ResidentMessageJobResult } from '@/lib/queue/contracts'

/** The obec's message to its residents goes out (lib/residents/message). A retry repeats nothing. */
export const processResidentMessageJob = async (
  data: ResidentMessageJobData,
  context?: { enqueuedAt?: number },
): Promise<ResidentMessageJobResult> => {
  const payload = await getWorkerPayload()
  const skip = (reason: string): ResidentMessageJobResult => {
    logger.info('Resident message skipped', { event: 'residents.message_skipped', messageId: data.messageId, reason })
    return { recipients: 0, skipped: reason }
  }

  const message = await payload.findByID({
    collection: 'resident-messages',
    id: data.messageId,
    depth: 0,
    overrideAccess: true,
    disableErrors: true,
  })
  if (!message) return skip('message_missing')
  if (isFromBeforeRecord(message, context?.enqueuedAt)) return skip('stale_job')
  if (message.sentAt) return skip('already_sent')

  const obec = await payload.findByID({
    collection: 'municipalities',
    id: requiredRelationNumber(message.municipality),
    depth: 0,
    overrideAccess: true,
    disableErrors: true,
  })
  if (!obec) return skip('municipality_missing')
  if (isReadOnly(obec.billingStatus ?? 'active')) return skip('municipality_read_only')

  const sent = await deliverResidentMessage(payload, message, { id: obec.id, name: obec.name })
  await payload.update({
    collection: 'resident-messages',
    id: message.id,
    data: { recipients: sent.recipients, sentAt: new Date().toISOString() },
    overrideAccess: true,
  })
  logger.info('Resident message sent', {
    event: 'residents.message_sent',
    messageId: message.id,
    municipalityId: obec.id,
    ...sent,
  })
  return { recipients: sent.recipients }
}
