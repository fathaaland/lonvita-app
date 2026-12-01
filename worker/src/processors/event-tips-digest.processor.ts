import { sendEventTipsDigest } from '@/lib/notifications/event-tips'

import { getWorkerPayload } from '../runtime/payload'

import type { EventTipsDigestJobResult } from '@/lib/queue/contracts'

/** "Novinky a tipy na akce" — the weekly run (lib/notifications/event-tips). Retry-safe by its keys. */
export const processEventTipsDigestJob = async (): Promise<EventTipsDigestJobResult> => {
  const { planned: _planned, ...result } = await sendEventTipsDigest(await getWorkerPayload())
  return result
}
