import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TABLE "operational_switches" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"sms_paused" boolean DEFAULT false,
  	"imports_paused" boolean DEFAULT false,
  	"tips_digest_paused" boolean DEFAULT false,
  	"updated_at" timestamp(3) with time zone,
  	"created_at" timestamp(3) with time zone
  );
  `)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP TABLE "operational_switches" CASCADE;`)
}
