import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`SET LOCAL lock_timeout = '5s'`)
  await db.execute(sql`
   ALTER TABLE "event_import_candidates" ADD COLUMN "image_id" integer;
  ALTER TABLE "event_import_candidates" ADD COLUMN "accessibility_tags" jsonb;
  ALTER TABLE "event_import_candidates" ADD COLUMN "capacity" numeric;
  ALTER TABLE "event_import_candidates" ADD CONSTRAINT "event_import_candidates_image_id_media_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "event_import_candidates_image_idx" ON "event_import_candidates" USING btree ("image_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`SET LOCAL lock_timeout = '5s'`)
  await db.execute(sql`
   ALTER TABLE "event_import_candidates" DROP CONSTRAINT "event_import_candidates_image_id_media_id_fk";
  
  DROP INDEX "event_import_candidates_image_idx";
  ALTER TABLE "event_import_candidates" DROP COLUMN "image_id";
  ALTER TABLE "event_import_candidates" DROP COLUMN "accessibility_tags";
  ALTER TABLE "event_import_candidates" DROP COLUMN "capacity";`)
}
