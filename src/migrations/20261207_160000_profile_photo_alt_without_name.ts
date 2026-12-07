import { MigrateDownArgs, MigrateUpArgs, sql } from '@payloadcms/db-postgres'

/**
 * Profile photos used to be uploaded with the person's full name as `alt` (Google photos too).
 * Media rows are readable by id, so that made the uploads a directory of names. New uploads go with
 * a neutral alt (setProfileAvatar, importGoogleAvatar); the ones already stored get the same one.
 * Organization logos keep the organization's name, which is public anyway. Data only, no schema.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  // Gives up after 5 s instead of queueing the app behind the UPDATE (scripts/check-migration-lock-timeout.mjs).
  await db.execute(sql`SET LOCAL lock_timeout = '5s'`)
  await db.execute(sql`
    UPDATE "media" SET "alt" = 'Profilová fotka'
    WHERE "id" IN (SELECT "avatar_id" FROM "profiles" WHERE "avatar_id" IS NOT NULL)
      AND "alt" IS DISTINCT FROM 'Profilová fotka'
  `)
}

export async function down(_args: MigrateDownArgs): Promise<void> {
  // The names aren't brought back.
}
