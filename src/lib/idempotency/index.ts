import { createHash } from 'node:crypto'

import { cacheRedis } from '@/lib/cache/redis'
import { logger, serializeError } from '@/lib/logger'
import { sessionTokenFromCookies } from '@/lib/security/rate-limit'

/**
 * `Idempotency-Key` for creating things: a double click, or a phone that sends the form again after
 * its connection dropped mid-answer, gets the first answer back instead of a second event, message
 * or request.
 *
 * The client (integrations/payload/client, `post(…, { idempotent: true })`) derives the key from the
 * path and the body, so pressing the button again within the window with the same content is the
 * same request — the case the user can't tell apart from "it didn't go through". The key is scoped
 * to the session here: a key never matches another user's request.
 *
 * Flow: SET NX a "pending" marker → run → keep a 2xx answer for REPLAY_SECONDS. A second request
 * while the first runs gets 409 (the client says it's still being processed); one after it gets the
 * stored answer with `Idempotent-Replayed: true`. A non-2xx answer or a throw clears the key, so a
 * corrected retry runs normally.
 *
 * Fail-open: no header, no session, no Redis or Redis failing → the request runs as without this.
 * It's a guard against duplicates, not what correctness rests on (unique indexes stay that).
 */

/** How long the same request answers from the stored response. */
export const REPLAY_SECONDS = 10 * 60
/** Upper bound on one run; a crashed function leaves the marker this long at most. */
const PENDING_SECONDS = 90
/** Answers larger than this aren't stored (a create answers with one document). */
const MAX_STORED_BYTES = 256 * 1024
const KEY_SHAPE = /^[A-Za-z0-9_-]{16,128}$/

export const IDEMPOTENCY_HEADER = 'idempotency-key'

type Stored = { s: 'pending' } | { s: 'done'; status: number; type: string | null; body: string }

const hash = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 32)

const inProgress = () =>
  Response.json(
    { errors: [{ message: 'Stejný požadavek se právě zpracovává. Počkejte prosím chvíli.' }] },
    { status: 409, headers: { 'Retry-After': '2' } },
  )

export async function withIdempotency(request: Request, run: () => Promise<Response>): Promise<Response> {
  const key = request.headers.get(IDEMPOTENCY_HEADER)
  const session = sessionTokenFromCookies(request.headers.get('cookie'))
  const redis = cacheRedis()
  if (!key || !KEY_SHAPE.test(key) || !session || !redis) return run()

  const path = new URL(request.url).pathname
  const storeKey = `idem:${hash(session)}:${request.method}:${path}:${key}`

  let claimed: boolean
  try {
    claimed = (await redis.set(storeKey, JSON.stringify({ s: 'pending' } satisfies Stored), 'EX', PENDING_SECONDS, 'NX')) === 'OK'
  } catch (error) {
    logger.warn('Idempotency store unreachable — running without it', { event: 'idempotency.unavailable', ...serializeError(error) })
    return run()
  }

  if (!claimed) {
    try {
      const raw = await redis.get(storeKey)
      const stored = raw ? (JSON.parse(raw) as Stored) : null
      if (stored?.s === 'done') {
        logger.info('Repeated request answered from the first one', { event: 'idempotency.replayed', path })
        return new Response(stored.body, {
          status: stored.status,
          headers: { ...(stored.type ? { 'Content-Type': stored.type } : {}), 'Idempotent-Replayed': 'true' },
        })
      }
      // Gone between SET and GET (expired, cleared after a failure): the first one is over without
      // an answer worth replaying — say "in progress" rather than risk a duplicate; the retry runs.
      return inProgress()
    } catch (error) {
      logger.warn('Idempotency store unreadable', { event: 'idempotency.unavailable', ...serializeError(error) })
      return inProgress()
    }
  }

  const clear = async () => {
    try {
      await redis.del(storeKey)
    } catch {
      // The pending marker runs out on its own in PENDING_SECONDS.
    }
  }

  let response: Response
  try {
    response = await run()
  } catch (error) {
    await clear()
    throw error
  }

  if (response.status < 200 || response.status >= 300) {
    await clear()
    return response
  }

  try {
    const body = await response.clone().text()
    if (body.length > MAX_STORED_BYTES) {
      await clear()
      return response
    }
    const stored: Stored = { s: 'done', status: response.status, type: response.headers.get('content-type'), body }
    await redis.set(storeKey, JSON.stringify(stored), 'EX', REPLAY_SECONDS)
  } catch (error) {
    logger.warn('Idempotent answer not stored', { event: 'idempotency.store_failed', ...serializeError(error) })
    await clear()
  }
  return response
}

/** Route-handler form: `export const POST = idempotent(async (request, context) => …)`. */
export const idempotent =
  <C>(handler: (request: Request, context: C) => Promise<Response>) =>
  (request: Request, context: C): Promise<Response> =>
    withIdempotency(request, () => handler(request, context))
