import { executeAuthStrategies } from 'payload'

import type { Payload, TypedUser } from 'payload'

/**
 * Who is signed in on this request — the configured auth strategies only. `payload.auth()` also
 * works out the user's permissions on every collection (getAccessResults): each collection's access
 * functions run, and with them the role lookups in user-roles — a dozen queries per request that showed
 * up in Sentry as an N+1 on every custom route, none of which ever read the permissions.
 */
export async function authUser(payload: Payload, headers: Headers): Promise<{ user: TypedUser | null }> {
  const { user } = await executeAuthStrategies({ headers, payload })
  return { user: (user as TypedUser | null) ?? null }
}
