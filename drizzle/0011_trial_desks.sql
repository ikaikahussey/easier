-- Trial desks: a compliance desk used before there is an account. One sealed blob per desk,
-- found by the hash of a token in the visitor's cookie, and removed after it expires.
-- No grant to easier_app: only system (server) code reads or writes it.
CREATE TABLE IF NOT EXISTS "trial_desks" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "token_hash" text NOT NULL UNIQUE,
  "program" text NOT NULL,
  "data_enc" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "trial_desks_expires_idx" ON "trial_desks" ("expires_at");
