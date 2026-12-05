import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_municipalities_licence_next_tier_approval" AS ENUM('pending', 'approved', 'rejected');
  ALTER TABLE "municipalities" ADD COLUMN "licence_next_tier_approval" "enum_municipalities_licence_next_tier_approval";`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "municipalities" DROP COLUMN "licence_next_tier_approval";
  DROP TYPE "public"."enum_municipalities_licence_next_tier_approval";`)
}
