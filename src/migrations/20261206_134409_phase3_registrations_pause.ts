import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TABLE "operational_switches_rels" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"events_id" integer
  );
  
  ALTER TABLE "operational_switches_rels" ADD CONSTRAINT "operational_switches_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."operational_switches"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "operational_switches_rels" ADD CONSTRAINT "operational_switches_rels_events_fk" FOREIGN KEY ("events_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "operational_switches_rels_order_idx" ON "operational_switches_rels" USING btree ("order");
  CREATE INDEX "operational_switches_rels_parent_idx" ON "operational_switches_rels" USING btree ("parent_id");
  CREATE INDEX "operational_switches_rels_path_idx" ON "operational_switches_rels" USING btree ("path");
  CREATE INDEX "operational_switches_rels_events_id_idx" ON "operational_switches_rels" USING btree ("events_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP TABLE "operational_switches_rels" CASCADE;`)
}
