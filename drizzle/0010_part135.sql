-- Part 135 Currency Desk: each pilot's checks, training and medical with their due dates.
-- Program settings, sealed records, and an append-only log. Only members of the operator's
-- organization can read or write these tables; staff get no policy. Records are archived,
-- never deleted: the restricted role has no DELETE grant.
CREATE TABLE IF NOT EXISTS "p135_programs" (
  "org_id" uuid PRIMARY KEY NOT NULL REFERENCES "organizations"("id"),
  "time_zone" text NOT NULL,
  "created_by" uuid NOT NULL REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "p135_records" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL REFERENCES "p135_programs"("org_id"),
  "kind" text NOT NULL,
  "data_enc" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "p135_records_org_kind_idx" ON "p135_records" ("org_id", "kind");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "p135_log" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL REFERENCES "p135_programs"("org_id"),
  "actor_id" uuid REFERENCES "users"("id"),
  "type" text NOT NULL,
  "payload_enc" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "p135_log_org_idx" ON "p135_log" ("org_id", "created_at");
--> statement-breakpoint
GRANT SELECT, INSERT ON "p135_programs" TO easier_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "p135_records" TO easier_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON "p135_log" TO easier_app;
--> statement-breakpoint
ALTER TABLE "p135_programs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY p135_programs_member ON "p135_programs" FOR ALL TO easier_app
  USING (is_member(org_id)) WITH CHECK (is_member(org_id) AND created_by = app_user());
--> statement-breakpoint
ALTER TABLE "p135_records" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY p135_records_member ON "p135_records" FOR ALL TO easier_app
  USING (is_member(org_id)) WITH CHECK (is_member(org_id));
--> statement-breakpoint
ALTER TABLE "p135_log" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY p135_log_member ON "p135_log" FOR ALL TO easier_app
  USING (is_member(org_id)) WITH CHECK (is_member(org_id) AND actor_id = app_user());
