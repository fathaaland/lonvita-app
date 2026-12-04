import { MigrateDownArgs, MigrateUpArgs, sql } from '@payloadcms/db-postgres'

/**
 * Expo push tokens for the native apps. One row per installed app instance; `revoked_at` marks a
 * token the device or APNs/FCM retired, so a stale row never receives a push.
 * See collections/DeviceTokens and lib/notifications/push.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  DO $$ BEGIN
    CREATE TYPE "public"."enum_device_tokens_platform" AS ENUM('ios', 'android');
  EXCEPTION WHEN duplicate_object THEN NULL; END $$;

  CREATE TABLE IF NOT EXISTS "device_tokens" (
    "id" serial PRIMARY KEY NOT NULL,
    "user_id" integer NOT NULL,
    "platform" "enum_device_tokens_platform" NOT NULL,
    "token" varchar NOT NULL,
    "app_version" varchar,
    "last_seen_at" timestamp(3) with time zone,
    "revoked_at" timestamp(3) with time zone,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN IF NOT EXISTS "device_tokens_id" integer;

  DO $$ BEGIN
    ALTER TABLE "device_tokens" ADD CONSTRAINT "device_tokens_user_id_users_id_fk"
      FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  EXCEPTION WHEN duplicate_object THEN NULL; END $$;

  DO $$ BEGIN
    ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_device_tokens_fk"
      FOREIGN KEY ("device_tokens_id") REFERENCES "public"."device_tokens"("id") ON DELETE cascade ON UPDATE no action;
  EXCEPTION WHEN duplicate_object THEN NULL; END $$;

  CREATE UNIQUE INDEX IF NOT EXISTS "device_tokens_token_idx" ON "device_tokens" USING btree ("token");
  CREATE INDEX IF NOT EXISTS "device_tokens_user_idx" ON "device_tokens" USING btree ("user_id");
  CREATE INDEX IF NOT EXISTS "device_tokens_last_seen_at_idx" ON "device_tokens" USING btree ("last_seen_at");
  CREATE INDEX IF NOT EXISTS "device_tokens_revoked_at_idx" ON "device_tokens" USING btree ("revoked_at");
  CREATE INDEX IF NOT EXISTS "device_tokens_updated_at_idx" ON "device_tokens" USING btree ("updated_at");
  CREATE INDEX IF NOT EXISTS "device_tokens_created_at_idx" ON "device_tokens" USING btree ("created_at");
  CREATE INDEX IF NOT EXISTS "payload_locked_documents_rels_device_tokens_id_idx" ON "payload_locked_documents_rels" USING btree ("device_tokens_id");`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT IF EXISTS "payload_locked_documents_rels_device_tokens_fk";
  DROP INDEX IF EXISTS "payload_locked_documents_rels_device_tokens_id_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN IF EXISTS "device_tokens_id";
  DROP TABLE IF EXISTS "device_tokens" CASCADE;
  DROP TYPE IF EXISTS "public"."enum_device_tokens_platform";`)
}
