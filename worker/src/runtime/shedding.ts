import { logger, serializeError } from '@/lib/logger'
import { emailBacklogAlertThreshold } from '@/lib/queue/options'
import { getEmailQueue } from '@/lib/queue/queues'

/**
 * Load shedding: while the e-mail queue holds more than EMAIL_BACKLOG_ALERT waiting e-mails (a big
 * cancellation, a campaign), work nobody is waiting for — the tips digest, scheduled checks of import
 * sources — is skipped instead of adding its own e-mails and queries on top. Both come again on their
 * next run; what someone triggered themselves (a pasted program, a registration e-mail) is never shed.
 *
 * Read at most every SHEDDING_TTL_MS per process. Fail-open: a queue length that can't be read sheds
 * nothing — shedding is an optimisation, it must not stop work because Redis hiccuped.
 */
export const SHEDDING_TTL_MS = 30_000

let cached: { at: number; overloaded: boolean } | null = null

export async function emailQueueOverloaded(now = Date.now(), waiting: () => Promise<number> = () => getEmailQueue().getWaitingCount()): Promise<boolean> {
  if (cached && now - cached.at < SHEDDING_TTL_MS) return cached.overloaded
  try {
    const emailsWaiting = await waiting()
    const threshold = emailBacklogAlertThreshold()
    const overloaded = emailsWaiting > threshold
    if (overloaded) logger.warn('Shedding optional work — e-mail queue backlog', { event: 'queue.shedding', emailsWaiting, threshold })
    cached = { at: now, overloaded }
    return overloaded
  } catch (error) {
    logger.warn('E-mail queue length unknown — shedding nothing', { event: 'queue.shedding_unknown', ...serializeError(error) })
    return false
  }
}

/** For tests: read the queue again on the next call. */
export const resetSheddingCache = (): void => {
  cached = null
}
