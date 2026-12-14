import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

// Payload 3.96 shortens foreign key names over Postgres' 63 characters. The old name is in the database
// the way Postgres cut it. A rename instead of the generated drop + add: no table scan, no moment
// without the key.
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`SET LOCAL lock_timeout = '5s'`)
  await db.execute(sql`
   ALTER TABLE "event_deletion_requests" RENAME CONSTRAINT "event_deletion_requests_requester_municipality_id_municipalitie" TO "event_deletion_requests_requester_municipality_id_m_29bc4662_fk";`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "event_deletion_requests" RENAME CONSTRAINT "event_deletion_requests_requester_municipality_id_m_29bc4662_fk" TO "event_deletion_requests_requester_municipality_id_municipalitie";`)
}
