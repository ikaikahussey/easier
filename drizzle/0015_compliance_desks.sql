-- Compliance desks built from a definition (src/programs/desks): one program row per organization
-- and desk, sealed records, and an append-only log. As with the Part 135 desk, only members of the
-- organization can read or write these tables; staff get no policy. Records are archived, never
-- deleted: the restricted role has no DELETE grant, and cannot change a program row or the log.
CREATE TABLE IF NOT EXISTS "desk_programs" (
  "org_id" uuid NOT NULL REFERENCES "organizations"("id"),
  "slug" text NOT NULL,
  "time_zone" text NOT NULL,
  "created_by" uuid NOT NULL REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "desk_programs_pk" PRIMARY KEY ("org_id", "slug")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "desk_records" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "slug" text NOT NULL,
  "kind" text NOT NULL,
  "data_enc" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "desk_records_program_fk" FOREIGN KEY ("org_id", "slug") REFERENCES "desk_programs"("org_id", "slug")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "desk_records_program_kind_idx" ON "desk_records" ("org_id", "slug", "kind");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "desk_log" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "slug" text NOT NULL,
  "actor_id" uuid REFERENCES "users"("id"),
  "type" text NOT NULL,
  "payload_enc" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "desk_log_program_fk" FOREIGN KEY ("org_id", "slug") REFERENCES "desk_programs"("org_id", "slug")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "desk_log_program_idx" ON "desk_log" ("org_id", "slug", "created_at");
--> statement-breakpoint
GRANT SELECT, INSERT ON "desk_programs" TO easier_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "desk_records" TO easier_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON "desk_log" TO easier_app;
--> statement-breakpoint
ALTER TABLE "desk_programs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY desk_programs_member ON "desk_programs" FOR ALL TO easier_app
  USING (is_member(org_id)) WITH CHECK (is_member(org_id) AND created_by = app_user());
--> statement-breakpoint
ALTER TABLE "desk_records" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY desk_records_member ON "desk_records" FOR ALL TO easier_app
  USING (is_member(org_id)) WITH CHECK (is_member(org_id));
--> statement-breakpoint
ALTER TABLE "desk_log" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY desk_log_member ON "desk_log" FOR ALL TO easier_app
  USING (is_member(org_id)) WITH CHECK (is_member(org_id) AND actor_id = app_user());
