import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`SET LOCAL lock_timeout = '5s'`)
  await db.execute(sql`
   ALTER TYPE "public"."enum_profiles_email_muted" ADD VALUE 'obec_message' BEFORE 'my_registrations';
  ALTER TYPE "public"."enum_consents_type" ADD VALUE 'organizer_terms';
  ALTER TYPE "public"."enum_consents_type" ADD VALUE 'processing_terms';
  ALTER TYPE "public"."enum_consents_type" ADD VALUE 'age_18_plus';
  CREATE TABLE "resident_messages" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"municipality_id" integer NOT NULL,
  	"sent_by_id" integer,
  	"title" varchar NOT NULL,
  	"message" varchar NOT NULL,
  	"recipients" numeric,
  	"sent_at" timestamp(3) with time zone,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  ALTER TABLE "municipalities" ADD COLUMN "payment_demand_delivered_at" timestamp(3) with time zone;
  ALTER TABLE "municipalities" ADD COLUMN "ai_credit_basis" jsonb;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "resident_messages_id" integer;
  ALTER TABLE "resident_messages" ADD CONSTRAINT "resident_messages_municipality_id_municipalities_id_fk" FOREIGN KEY ("municipality_id") REFERENCES "public"."municipalities"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "resident_messages" ADD CONSTRAINT "resident_messages_sent_by_id_users_id_fk" FOREIGN KEY ("sent_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "resident_messages_municipality_idx" ON "resident_messages" USING btree ("municipality_id");
  CREATE INDEX "resident_messages_sent_by_idx" ON "resident_messages" USING btree ("sent_by_id");
  CREATE INDEX "resident_messages_updated_at_idx" ON "resident_messages" USING btree ("updated_at");
  CREATE INDEX "resident_messages_created_at_idx" ON "resident_messages" USING btree ("created_at");
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_resident_messages_fk" FOREIGN KEY ("resident_messages_id") REFERENCES "public"."resident_messages"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_resident_messages_id_idx" ON "payload_locked_documents_rels" USING btree ("resident_messages_id");`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "resident_messages" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "resident_messages" CASCADE;
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_resident_messages_fk";
  
  ALTER TABLE "profiles_email_muted" ALTER COLUMN "value" SET DATA TYPE text;
  DROP TYPE "public"."enum_profiles_email_muted";
  CREATE TYPE "public"."enum_profiles_email_muted" AS ENUM('my_registrations', 'volunteering', 'my_events', 'my_requests', 'obec_requests');
  ALTER TABLE "profiles_email_muted" ALTER COLUMN "value" SET DATA TYPE "public"."enum_profiles_email_muted" USING "value"::"public"."enum_profiles_email_muted";
  ALTER TABLE "consents" ALTER COLUMN "type" SET DATA TYPE text;
  DROP TYPE "public"."enum_consents_type";
  CREATE TYPE "public"."enum_consents_type" AS ENUM('platform_terms', 'marketing', 'age_15_plus');
  ALTER TABLE "consents" ALTER COLUMN "type" SET DATA TYPE "public"."enum_consents_type" USING "type"::"public"."enum_consents_type";
  DROP INDEX "payload_locked_documents_rels_resident_messages_id_idx";
  ALTER TABLE "municipalities" DROP COLUMN "payment_demand_delivered_at";
  ALTER TABLE "municipalities" DROP COLUMN "ai_credit_basis";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "resident_messages_id";`)
}
