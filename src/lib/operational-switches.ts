import { logger, serializeError } from '@/lib/logger'

import type { Payload, PayloadRequest } from 'payload'

/** The switches of globals/OperationalSwitches, as the code reads them. */
export type OperationalSwitches = {
  smsPaused: boolean
  importsPaused: boolean
  tipsDigestPaused: boolean
  /** Events new registrations are refused for (Registrations guardPausedRegistration). */
  registrationsPausedEventIds: number[]
}

const ALL_ON: OperationalSwitches = { smsPaused: false, importsPaused: false, tipsDigestPaused: false, registrationsPausedEventIds: [] }

/** How long a process trusts what it read — a flip in the admin reaches every instance within this,
 * and an SMS queue draining thousands of jobs reads the global twice a minute, not once per SMS. */
export const OPERATIONAL_SWITCHES_TTL_MS = 30_000

let cached: { at: number; value: OperationalSwitches } | null = null

/**
 * The platform's switches, cached per process. When the global can't be read (the database is the
 * thing having trouble) nothing is paused: the switches hold work back on purpose, an outage of the
 * read must not do it by accident.
 *
 * `req`: read on that request's transaction. A hook already inside a transaction must pass it — a read
 * on a connection of its own waits for one while every transaction of a sign-up rush holds the pool.
 */
export async function readOperationalSwitches(payload: Payload, now = Date.now(), req?: PayloadRequest): Promise<OperationalSwitches> {
  if (cached && now - cached.at < OPERATIONAL_SWITCHES_TTL_MS) return cached.value
  if (req) return readFresh(payload, now, req)
  // Without a transaction: one read for everybody asking at once (the workers' jobs on a cold start).
  if (!pending) pending = readFresh(payload, now).finally(() => (pending = null))
  return pending
}

let pending: Promise<OperationalSwitches> | null = null

async function readFresh(payload: Payload, now: number, req?: PayloadRequest): Promise<OperationalSwitches> {
  try {
    const doc = (await payload.findGlobal({ slug: 'operational-switches', depth: 0, overrideAccess: true, ...(req ? { req } : {}) })) as
      | (Partial<Record<'smsPaused' | 'importsPaused' | 'tipsDigestPaused', boolean | null>> & { registrationsPausedEvents?: unknown })
      | null
    const value: OperationalSwitches = {
      smsPaused: doc?.smsPaused === true,
      importsPaused: doc?.importsPaused === true,
      tipsDigestPaused: doc?.tipsDigestPaused === true,
      registrationsPausedEventIds: Array.isArray(doc?.registrationsPausedEvents)
        ? doc.registrationsPausedEvents
            .map((item: unknown) => Number(typeof item === 'object' && item !== null ? (item as { id: unknown }).id : item))
            .filter((id) => Number.isInteger(id) && id > 0)
        : [],
    }
    cached = { at: now, value }
    return value
  } catch (error) {
    logger.warn('Operational switches unreadable — nothing paused', {
      event: 'operational_switches.read_failed',
      ...serializeError(error),
    })
    return cached?.value ?? ALL_ON
  }
}

/** For tests: read the global again on the next call. */
export const resetOperationalSwitchesCache = (): void => {
  cached = null
  pending = null
}
