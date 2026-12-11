import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`SET LOCAL lock_timeout = '5s'`)
  await db.execute(sql`
   CREATE TYPE "public"."enum_email_usage_kind" AS ENUM('cancellation', 'change', 'message', 'reminder', 'feedback');
  CREATE TYPE "public"."enum_package_orders_service" AS ENUM('sms', 'scraping');
  CREATE TYPE "public"."enum_package_orders_kind" AS ENUM('upgrade', 'runs_topup');
  CREATE TYPE "public"."enum_package_orders_from_package" AS ENUM('s', 'm', 'l');
  CREATE TYPE "public"."enum_package_orders_to_package" AS ENUM('s', 'm', 'l');
  CREATE TYPE "public"."enum_package_orders_status" AS ENUM('requested', 'confirmed', 'rejected', 'cancelled');
  CREATE TABLE "email_usage" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"municipality_id" integer,
  	"organization_id" integer,
  	"event_id" numeric,
  	"kind" "enum_email_usage_kind" NOT NULL,
  	"recipients" numeric NOT NULL,
  	"dedup_key" varchar,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "package_orders" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"municipality_id" integer,
  	"service" "enum_package_orders_service" NOT NULL,
  	"kind" "enum_package_orders_kind" NOT NULL,
  	"from_package" "enum_package_orders_from_package",
  	"to_package" "enum_package_orders_to_package",
  	"runs" numeric,
  	"price_czk" numeric NOT NULL,
  	"period_key" varchar NOT NULL,
  	"status" "enum_package_orders_status" DEFAULT 'requested' NOT NULL,
  	"requested_by_id" integer,
  	"decided_by_id" integer,
  	"decided_at" timestamp(3) with time zone,
  	"decision_note" varchar,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  ALTER TABLE "municipalities" ADD COLUMN "scraping_runs_override" numeric;
  ALTER TABLE "municipalities" ADD COLUMN "scraping_runs_alert_state" varchar;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "email_usage_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "package_orders_id" integer;
  ALTER TABLE "billing_settings" ADD COLUMN "scraping_packages_s_runs_per_year" numeric DEFAULT 200 NOT NULL;
  ALTER TABLE "billing_settings" ADD COLUMN "scraping_packages_m_runs_per_year" numeric DEFAULT 600 NOT NULL;
  ALTER TABLE "billing_settings" ADD COLUMN "scraping_packages_l_runs_per_year" numeric DEFAULT 1500 NOT NULL;
  ALTER TABLE "billing_settings" ADD COLUMN "scraping_runs_topup_runs" numeric DEFAULT 100 NOT NULL;
  ALTER TABLE "billing_settings" ADD COLUMN "scraping_runs_topup_price_czk" numeric DEFAULT 1500 NOT NULL;
  ALTER TABLE "email_usage" ADD CONSTRAINT "email_usage_municipality_id_municipalities_id_fk" FOREIGN KEY ("municipality_id") REFERENCES "public"."municipalities"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "email_usage" ADD CONSTRAINT "email_usage_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "package_orders" ADD CONSTRAINT "package_orders_municipality_id_municipalities_id_fk" FOREIGN KEY ("municipality_id") REFERENCES "public"."municipalities"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "package_orders" ADD CONSTRAINT "package_orders_requested_by_id_users_id_fk" FOREIGN KEY ("requested_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "package_orders" ADD CONSTRAINT "package_orders_decided_by_id_users_id_fk" FOREIGN KEY ("decided_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "email_usage_municipality_idx" ON "email_usage" USING btree ("municipality_id");
  CREATE INDEX "email_usage_organization_idx" ON "email_usage" USING btree ("organization_id");
  CREATE UNIQUE INDEX "email_usage_dedup_key_idx" ON "email_usage" USING btree ("dedup_key");
  CREATE INDEX "email_usage_updated_at_idx" ON "email_usage" USING btree ("updated_at");
  CREATE INDEX "email_usage_created_at_idx" ON "email_usage" USING btree ("created_at");
  CREATE INDEX "package_orders_municipality_idx" ON "package_orders" USING btree ("municipality_id");
  CREATE INDEX "package_orders_period_key_idx" ON "package_orders" USING btree ("period_key");
  CREATE INDEX "package_orders_status_idx" ON "package_orders" USING btree ("status");
  CREATE INDEX "package_orders_requested_by_idx" ON "package_orders" USING btree ("requested_by_id");
  CREATE INDEX "package_orders_decided_by_idx" ON "package_orders" USING btree ("decided_by_id");
  CREATE INDEX "package_orders_updated_at_idx" ON "package_orders" USING btree ("updated_at");
  CREATE INDEX "package_orders_created_at_idx" ON "package_orders" USING btree ("created_at");
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_email_usage_fk" FOREIGN KEY ("email_usage_id") REFERENCES "public"."email_usage"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_package_orders_fk" FOREIGN KEY ("package_orders_id") REFERENCES "public"."package_orders"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_email_usage_id_idx" ON "payload_locked_documents_rels" USING btree ("email_usage_id");
  CREATE INDEX "payload_locked_documents_rels_package_orders_id_idx" ON "payload_locked_documents_rels" USING btree ("package_orders_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "email_usage" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "package_orders" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "email_usage" CASCADE;
  DROP TABLE "package_orders" CASCADE;
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_email_usage_fk";
  
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_package_orders_fk";
  
  DROP INDEX "payload_locked_documents_rels_email_usage_id_idx";
  DROP INDEX "payload_locked_documents_rels_package_orders_id_idx";
  ALTER TABLE "municipalities" DROP COLUMN "scraping_runs_override";
  ALTER TABLE "municipalities" DROP COLUMN "scraping_runs_alert_state";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "email_usage_id";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "package_orders_id";
  ALTER TABLE "billing_settings" DROP COLUMN "scraping_packages_s_runs_per_year";
  ALTER TABLE "billing_settings" DROP COLUMN "scraping_packages_m_runs_per_year";
  ALTER TABLE "billing_settings" DROP COLUMN "scraping_packages_l_runs_per_year";
  ALTER TABLE "billing_settings" DROP COLUMN "scraping_runs_topup_runs";
  ALTER TABLE "billing_settings" DROP COLUMN "scraping_runs_topup_price_czk";
  DROP TYPE "public"."enum_email_usage_kind";
  DROP TYPE "public"."enum_package_orders_service";
  DROP TYPE "public"."enum_package_orders_kind";
  DROP TYPE "public"."enum_package_orders_from_package";
  DROP TYPE "public"."enum_package_orders_to_package";
  DROP TYPE "public"."enum_package_orders_status";`)
}
