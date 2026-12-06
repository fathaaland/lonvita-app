import { cacheRedis } from '@/lib/cache/redis'
import { logger, serializeError } from '@/lib/logger'

/**
 * Circuit breakers for the outside services a burst of traffic leans on: Nominatim (address search,
 * import geocoding) and the AI that reads imported events. Shared through Redis, so every web
 * function and every worker sees the same state.
 *
 * Closed: calls go through, failures are counted in a sliding window. `failures` of them within
 * `windowSeconds` open it: for `openSeconds` nobody calls the provider — a visitor's search returns
 * empty at once instead of hanging on a provider that is down, and the import queue pauses instead of
 * spending its attempts. Then the next call is let through again (half-open); its failure counts
 * towards opening it again.
 *
 * Without Redis (or with Redis down) the breaker stays closed and calls go through — it only
 * ever holds calls back because the provider failed, not because our own store did.
 */

export type BreakerName = 'nominatim' | 'anthropic'

type BreakerConfig = { failures: number; windowSeconds: number; openSeconds: number }

export const BREAKERS: Record<BreakerName, BreakerConfig> = {
  // A visitor waits on each lookup: a few timeouts in a row are enough to stop trying for a minute.
  nominatim: { failures: 5, windowSeconds: 60, openSeconds: 60 },
  // An import call takes up to two minutes and costs money; 5xx/429 in a row means the provider is
  // overloaded — come back in a few minutes rather than add to it.
  anthropic: { failures: 5, windowSeconds: 300, openSeconds: 180 },
}

const openKey = (name: BreakerName) => `cb:${name}:open`
const failKey = (name: BreakerName) => `cb:${name}:fail`

/**
 * Counts a failure and opens the breaker on the `failures`th within the window — atomically, so two
 * processes failing at once can't both miss the threshold. Returns 1 when this call opened it.
 */
const FAIL_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
if count >= tonumber(ARGV[2]) and redis.call('EXISTS', KEYS[2]) == 0 then
  redis.call('SET', KEYS[2], '1', 'EX', ARGV[3])
  redis.call('DEL', KEYS[1])
  return 1
end
return 0
`

/** Milliseconds until the breaker closes again, or 0 when calls may go through. */
export async function breakerOpenFor(name: BreakerName): Promise<number> {
  const redis = cacheRedis()
  if (!redis) return 0
  try {
    const ttl = await redis.pttl(openKey(name))
    return ttl > 0 ? ttl : 0
  } catch {
    return 0
  }
}

export async function recordBreakerFailure(name: BreakerName, error?: unknown): Promise<void> {
  const redis = cacheRedis()
  if (!redis) return
  const config = BREAKERS[name]
  try {
    const opened = await redis.eval(
      FAIL_SCRIPT,
      2,
      failKey(name),
      openKey(name),
      String(config.windowSeconds),
      String(config.failures),
      String(config.openSeconds),
    )
    if (opened === 1) {
      logger.error(`Circuit breaker opened: ${name}`, {
        event: 'circuit_breaker.opened',
        breaker: name,
        openSeconds: config.openSeconds,
        ...(error ? serializeError(error) : {}),
      })
    }
  } catch {
    // Redis unreachable: no breaker, the call simply failed.
  }
}

/** A call that succeeded: the failures before it no longer count towards opening. */
export async function recordBreakerSuccess(name: BreakerName): Promise<void> {
  const redis = cacheRedis()
  if (!redis) return
  try {
    await redis.del(failKey(name))
  } catch {
    // nothing to do
  }
}
