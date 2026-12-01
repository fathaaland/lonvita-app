import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "profiles" ADD COLUMN "last_tips_sent_at" timestamp(3) with time zone;
  ALTER TABLE "profiles" ADD COLUMN "last_tips_event_ids" jsonb;`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "profiles" DROP COLUMN "last_tips_sent_at";
  ALTER TABLE "profiles" DROP COLUMN "last_tips_event_ids";`)
}
