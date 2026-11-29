-- Start-first journey: answers saved before an account exists.
-- No grant to easier_app: only system (server) code reads or writes it.
CREATE TABLE IF NOT EXISTS "start_drafts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "token_hash" text NOT NULL UNIQUE,
  "user_id" uuid REFERENCES "users"("id") ON DELETE CASCADE,
  "org_id" uuid,
  "slug" text NOT NULL,
  "payload_enc" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "start_drafts_user" ON "start_drafts" ("user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "start_drafts_expires" ON "start_drafts" ("expires_at");
