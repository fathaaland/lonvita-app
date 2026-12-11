import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`SET LOCAL lock_timeout = '5s'`)
  await db.execute(sql`
   ALTER TYPE "public"."enum_event_sources_format" ADD VALUE 'microdata' BEFORE 'api';
  ALTER TYPE "public"."enum_event_sources_format" ADD VALUE 'wordpress' BEFORE 'api';
  ALTER TYPE "public"."enum_event_sources_format" ADD VALUE 'feed_dated' BEFORE 'api';
  ALTER TYPE "public"."enum_event_sources_format" ADD VALUE 'adapter' BEFORE 'html';
  ALTER TYPE "public"."enum_usage_events_operation_type" ADD VALUE 'event_import_adapter';
  ALTER TYPE "public"."enum_usage_events_operation_type" ADD VALUE 'event_import_discovery';
  ALTER TABLE "event_sources" ADD COLUMN "adapter" jsonb;
  ALTER TABLE "event_sources" ADD COLUMN "adapter_verified_at" timestamp(3) with time zone;
  ALTER TABLE "event_sources" ADD COLUMN "adapter_failures" numeric DEFAULT 0;`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "event_sources" ALTER COLUMN "format" SET DATA TYPE text;
  DROP TYPE "public"."enum_event_sources_format";
  CREATE TYPE "public"."enum_event_sources_format" AS ENUM('ical', 'jsonld', 'api', 'html', 'feed', 'pdf', 'image');
  ALTER TABLE "event_sources" ALTER COLUMN "format" SET DATA TYPE "public"."enum_event_sources_format" USING "format"::"public"."enum_event_sources_format";
  ALTER TABLE "usage_events" ALTER COLUMN "operation_type" SET DATA TYPE text;
  DROP TYPE "public"."enum_usage_events_operation_type";
  CREATE TYPE "public"."enum_usage_events_operation_type" AS ENUM('event_import', 'event_import_details');
  ALTER TABLE "usage_events" ALTER COLUMN "operation_type" SET DATA TYPE "public"."enum_usage_events_operation_type" USING "operation_type"::"public"."enum_usage_events_operation_type";
  ALTER TABLE "event_sources" DROP COLUMN "adapter";
  ALTER TABLE "event_sources" DROP COLUMN "adapter_verified_at";
  ALTER TABLE "event_sources" DROP COLUMN "adapter_failures";`)
}
