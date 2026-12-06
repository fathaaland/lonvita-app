import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE INDEX "events_visible_municipality_date_idx" ON "events" USING btree ("municipality_id","date_time") WHERE "events"."deleted_at" IS NULL AND "events"."is_draft" IS NOT TRUE AND "events"."status" <> 'cancelled';
  CREATE INDEX "registrations_live_event_status_idx" ON "registrations" USING btree ("event_id","status") WHERE "registrations"."deleted_at" IS NULL;
  CREATE INDEX "system_logs_created_at_brin_idx" ON "system_logs" USING brin ("created_at");
  CREATE INDEX "security_events_created_at_brin_idx" ON "security_events" USING brin ("created_at");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP INDEX "events_visible_municipality_date_idx";
  DROP INDEX "registrations_live_event_status_idx";
  DROP INDEX "system_logs_created_at_brin_idx";
  DROP INDEX "security_events_created_at_brin_idx";`)
}
