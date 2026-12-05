import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TYPE "public"."enum_event_sources_format" ADD VALUE 'api' BEFORE 'html';`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "event_sources" ALTER COLUMN "format" SET DATA TYPE text;
  DROP TYPE "public"."enum_event_sources_format";
  CREATE TYPE "public"."enum_event_sources_format" AS ENUM('ical', 'jsonld', 'html', 'feed', 'pdf', 'image');
  ALTER TABLE "event_sources" ALTER COLUMN "format" SET DATA TYPE "public"."enum_event_sources_format" USING "format"::"public"."enum_event_sources_format";`)
}
