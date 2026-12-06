import { logger, serializeError } from '@/lib/logger'

import type { Payload } from 'payload'

/** The switches of globals/OperationalSwitches, as the code reads them. */
export type OperationalSwitches = {
  smsPaused: boolean
  importsPaused: boolean
  tipsDigestPaused: boolean
}

const ALL_ON: OperationalSwitches = { smsPaused: false, importsPaused: false, tipsDigestPaused: false }

/** How long a process trusts what it read — a flip in the admin reaches every instance within this,
 * and an SMS queue draining thousands of jobs reads the global twice a minute, not once per SMS. */
export const OPERATIONAL_SWITCHES_TTL_MS = 30_000

let cached: { at: number; value: OperationalSwitches } | null = null

/**
 * The platform's switches, cached per process. When the global can't be read (the database is the
 * thing having trouble) nothing is paused: the switches hold work back on purpose, an outage of the
 * read must not do it by accident.
 */
export async function readOperationalSwitches(payload: Payload, now = Date.now()): Promise<OperationalSwitches> {
  if (cached && now - cached.at < OPERATIONAL_SWITCHES_TTL_MS) return cached.value
  try {
    const doc = (await payload.findGlobal({ slug: 'operational-switches', depth: 0, overrideAccess: true })) as
      | Partial<Record<keyof OperationalSwitches, boolean | null>>
      | null
    const value: OperationalSwitches = {
      smsPaused: doc?.smsPaused === true,
      importsPaused: doc?.importsPaused === true,
      tipsDigestPaused: doc?.tipsDigestPaused === true,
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
}
