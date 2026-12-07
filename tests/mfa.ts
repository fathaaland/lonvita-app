import { sql } from '@payloadcms/db-postgres'

import type { Payload } from 'payload'

/**
 * A test's platform admin as a real one is: with the second factor on (lib/auth/admin-mfa) — without
 * it the account acts as an ordinary user. Only the date is set, no secret, so the test can still sign
 * in with the password alone; the second step itself is tested in admin-mfa.int.spec.ts.
 */
export async function markSecondFactorOn(payload: Payload, userId: number): Promise<void> {
  await payload.db.drizzle.execute(sql`UPDATE "users" SET "totp_enabled_at" = now() WHERE "id" = ${userId}`)
}
