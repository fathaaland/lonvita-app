import { sendEventTipsDigest } from '@/lib/notifications/event-tips'
import { logger } from '@/lib/logger'
import { readOperationalSwitches } from '@/lib/operational-switches'

import { getWorkerPayload } from '../runtime/payload'

import type { EventTipsDigestJobResult } from '@/lib/queue/contracts'

/** "Novinky a tipy na akce" — the weekly run (lib/notifications/event-tips). Retry-safe by its keys. */
export const processEventTipsDigestJob = async (): Promise<EventTipsDigestJobResult> => {
  const payload = await getWorkerPayload()
  // Paused by the platform (globals/OperationalSwitches): nobody is marked as sent, so everyone due
  // gets theirs on the next run.
  if ((await readOperationalSwitches(payload)).tipsDigestPaused) {
    logger.info('Event tips digest skipped — paused', { event: 'event_tips.paused' })
    return { candidates: 0, emails: 0, nothingToSend: 0, obecInactive: 0 }
  }
  const { planned: _planned, ...result } = await sendEventTipsDigest(payload)
  return result
}
