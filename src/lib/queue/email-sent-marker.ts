import { Redis } from 'ioredis'

import { logger, serializeError } from '@/lib/logger'
import { queueConnectionOptions } from '@/lib/valkey/client'

/**
 * Remembers which recipients of a broadcast already got their e-mail, per recipient key (the
 * announcement and the person). A batch job carries up to a hundred people; when a rerun of the same
 * broadcast slices them differently (someone signed off in between), its jobs have new ids the queue
 * doesn't know — the marker is what still keeps each person from a second copy. Kept as long as a
 * finished e-mail job (deliveryJobOptions), which was the guarantee one job per person gave.
 *
 * Both calls fail open, like the SMS marker: with Redis unreachable the e-mail still goes out — a
 * duplicate is better than a cancellation nobody hears about.
 */
const MARKER_TTL_SECONDS = 7 * 24 * 60 * 60

const markerKey = (key: string) => `lonvita:email-sent:${key}`

let client: Redis | undefined
const getClient = (): Redis => {
  if (!client) {
    client = new Redis({ ...queueConnectionOptions, lazyConnect: false, maxRetriesPerRequest: 1, commandTimeout: 2_000 })
    client.on('error', () => undefined)
  }
  return client
}

/** Those of `keys` already sent. */
export async function emailsAlreadySent(keys: string[]): Promise<Set<string>> {
  if (keys.length === 0) return new Set()
  try {
    const values = await getClient().mget(keys.map(markerKey))
    return new Set(keys.filter((_, i) => values[i] !== null))
  } catch (error) {
    logger.warn('E-mail sent-markers unreadable', { event: 'email.marker_read_failed', count: keys.length, ...serializeError(error) })
    return new Set()
  }
}

export async function markEmailsSent(keys: string[]): Promise<void> {
  if (keys.length === 0) return
  try {
    const pipeline = getClient().pipeline()
    for (const key of keys) pipeline.set(markerKey(key), '1', 'EX', MARKER_TTL_SECONDS)
    await pipeline.exec()
  } catch (error) {
    logger.warn('E-mail sent-markers not written', { event: 'email.marker_write_failed', count: keys.length, ...serializeError(error) })
  }
}
