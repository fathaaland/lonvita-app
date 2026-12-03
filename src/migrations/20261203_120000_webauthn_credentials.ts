import { MigrateDownArgs, MigrateUpArgs, sql } from '@payloadcms/db-postgres'

/**
 * Passkeys for Face ID / Touch ID / Android biometrics. Public keys and a replay counter only —
 * no biometric data, no face images, no fingerprints. See collections/WebAuthnCredentials.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  CREATE TABLE IF NOT EXISTS "webauthn_credentials" (
    "id" serial PRIMARY KEY NOT NULL,
    "user_id" integer NOT NULL,
    "credential_id" varchar NOT NULL,
    "public_key" varchar NOT NULL,
    "counter" numeric DEFAULT 0 NOT NULL,
    "transports" varchar,
    "device_label" varchar,
    "device_type" varchar,
    "backed_up" boolean DEFAULT false,
    "aaguid" varchar,
    "last_used_at" timestamp(3) with time zone,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN IF NOT EXISTS "webauthn_credentials_id" integer;

  DO $$ BEGIN
    ALTER TABLE "webauthn_credentials" ADD CONSTRAINT "webauthn_credentials_user_id_users_id_fk"
      FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  EXCEPTION WHEN duplicate_object THEN NULL; END $$;

  DO $$ BEGIN
    ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_webauthn_credentials_fk"
      FOREIGN KEY ("webauthn_credentials_id") REFERENCES "public"."webauthn_credentials"("id") ON DELETE cascade ON UPDATE no action;
  EXCEPTION WHEN duplicate_object THEN NULL; END $$;

  CREATE UNIQUE INDEX IF NOT EXISTS "webauthn_credentials_credential_id_idx" ON "webauthn_credentials" USING btree ("credential_id");
  CREATE INDEX IF NOT EXISTS "webauthn_credentials_user_idx" ON "webauthn_credentials" USING btree ("user_id");
  CREATE INDEX IF NOT EXISTS "webauthn_credentials_last_used_at_idx" ON "webauthn_credentials" USING btree ("last_used_at");
  CREATE INDEX IF NOT EXISTS "webauthn_credentials_updated_at_idx" ON "webauthn_credentials" USING btree ("updated_at");
  CREATE INDEX IF NOT EXISTS "webauthn_credentials_created_at_idx" ON "webauthn_credentials" USING btree ("created_at");
  CREATE INDEX IF NOT EXISTS "payload_locked_documents_rels_webauthn_credentials_id_idx" ON "payload_locked_documents_rels" USING btree ("webauthn_credentials_id");`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT IF EXISTS "payload_locked_documents_rels_webauthn_credentials_fk";
  DROP INDEX IF EXISTS "payload_locked_documents_rels_webauthn_credentials_id_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN IF EXISTS "webauthn_credentials_id";
  DROP TABLE IF EXISTS "webauthn_credentials" CASCADE;`)
}
