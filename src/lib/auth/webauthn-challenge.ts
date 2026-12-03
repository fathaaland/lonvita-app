import { randomUUID } from 'node:crypto'

import Redis from 'ioredis'

import { queueConnectionOptions } from '@/lib/valkey/client'

/**
 * A WebAuthn challenge is good for one ceremony, once. The client gets an opaque id, the challenge
 * itself stays server-side for five minutes — long enough for a Face ID prompt, short enough that a
 * leaked id is useless. `GETDEL` makes the take atomic, so a replay finds nothing.
 */
export type WebAuthnChallengeType = 'registration' | 'authentication'

export type WebAuthnChallenge = {
  challenge: string
  type: WebAuthnChallengeType
  /** Set for registration — the challenge may only be completed by the account it was made for. */
  userId?: number
}

const KEY_PREFIX = 'webauthn:challenge:'
const TTL_SECONDS = 5 * 60

type ChallengeStore = Pick<Redis, 'set' | 'getdel'>

let client: Redis | null = null

const getRedis = (): ChallengeStore | null => {
  if (!process.env.REDIS_URL) return null
  if (!client) {
    client = new Redis({
      ...queueConnectionOptions,
      lazyConnect: false,
      maxRetriesPerRequest: 1,
      commandTimeout: 2_000,
    })
    client.on('error', () => undefined)
  }
  return client
}

const keyOf = (id: string) => `${KEY_PREFIX}${id}`

/** Stores a challenge and returns the opaque id the client echoes back. Throws when the store is
 * unavailable — a passkey ceremony without a server-side challenge is worse than "try later". */
export async function storeWebAuthnChallenge(
  challenge: WebAuthnChallenge,
  store: ChallengeStore | null = getRedis(),
): Promise<string> {
  if (!store) throw new Error('WebAuthn challenge store unavailable')
  const id = randomUUID()
  await store.set(keyOf(id), JSON.stringify(challenge), 'EX', TTL_SECONDS)
  return id
}

/** Reads and removes the challenge in one step. `null` covers expired, already used, malformed and
 * unknown ids — the caller answers all of them the same way, with no oracle. */
export async function takeWebAuthnChallenge(
  id: string,
  store: ChallengeStore | null = getRedis(),
): Promise<WebAuthnChallenge | null> {
  if (!store || !id) return null
  const raw = await store.getdel(keyOf(id))
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as WebAuthnChallenge
    if (!parsed?.challenge || !parsed.type) return null
    return parsed
  } catch {
    return null
  }
}
