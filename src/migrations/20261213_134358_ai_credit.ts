import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`SET LOCAL lock_timeout = '5s'`)
  await db.execute(sql`
   ALTER TABLE "municipalities" ADD COLUMN "scraping_credit_usd_override" numeric;
  ALTER TABLE "package_orders" ADD COLUMN "credit_usd" numeric;
  ALTER TABLE "billing_settings" ADD COLUMN "scraping_ai_share_percent" numeric DEFAULT 30 NOT NULL;
  ALTER TABLE "billing_settings" ADD COLUMN "usd_czk_rate" numeric DEFAULT 22.7 NOT NULL;`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "municipalities" DROP COLUMN "scraping_credit_usd_override";
  ALTER TABLE "package_orders" DROP COLUMN "credit_usd";
  ALTER TABLE "billing_settings" DROP COLUMN "scraping_ai_share_percent";
  ALTER TABLE "billing_settings" DROP COLUMN "usd_czk_rate";`)
}
