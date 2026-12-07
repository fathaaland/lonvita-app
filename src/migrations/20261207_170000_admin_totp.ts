import { MigrateDownArgs, MigrateUpArgs, sql } from '@payloadcms/db-postgres'

/** Second factor for platform admins (lib/auth/totp): the encrypted secret, the one being set up,
 * the last time step used (no replays) and the hashed recovery codes. Nullable columns only. */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  // Gives up after 5 s instead of queueing the app behind the ALTER (scripts/check-migration-lock-timeout.mjs).
  await db.execute(sql`SET LOCAL lock_timeout = '5s'`)
  await db.execute(sql`
  ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "totp_enabled_at" timestamp(3) with time zone;
  ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "totp_secret" varchar;
  ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "totp_pending_secret" varchar;
  ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "totp_last_step" numeric;
  ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "totp_recovery_codes" jsonb;`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "users" DROP COLUMN IF EXISTS "totp_enabled_at";
  ALTER TABLE "users" DROP COLUMN IF EXISTS "totp_secret";
  ALTER TABLE "users" DROP COLUMN IF EXISTS "totp_pending_secret";
  ALTER TABLE "users" DROP COLUMN IF EXISTS "totp_last_step";
  ALTER TABLE "users" DROP COLUMN IF EXISTS "totp_recovery_codes";`)
}
