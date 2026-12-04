import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "billing_settings" ALTER COLUMN "max_input_tokens_per_run" SET DEFAULT 250000;
  ALTER TABLE "billing_settings" ALTER COLUMN "scraping_cost_alert_usd_per_source" SET DEFAULT 2.5;`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "billing_settings" ALTER COLUMN "max_input_tokens_per_run" SET DEFAULT 60000;
  ALTER TABLE "billing_settings" ALTER COLUMN "scraping_cost_alert_usd_per_source" SET DEFAULT 0.5;`)
}
