-- Easier Stack (Comms, Pay, Data): projects, keys, messages awaiting approval, checkouts, usage.
-- No grant to easier_app: only system (server) code reads or writes these tables, and every
-- query is scoped by project_id. Message recipients and text are sealed (payload_enc).
CREATE TABLE IF NOT EXISTS "stack_projects" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "slug" text NOT NULL UNIQUE,
  "name" text NOT NULL,
  "owner_user_id" uuid NOT NULL REFERENCES "users"("id"),
  "monthly_cap_cents" integer DEFAULT 2500 NOT NULL,
  "time_zone" text DEFAULT 'Pacific/Honolulu' NOT NULL,
  "sms_from" text,
  "email_from" text,
  "postal_address" text,
  "webhook_url" text,
  "stripe_account" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "stack_keys" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL REFERENCES "stack_projects"("id"),
  "key_hash" text NOT NULL UNIQUE,
  "hint" text NOT NULL,
  "created_by" uuid NOT NULL REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "revoked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "stack_templates" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL REFERENCES "stack_projects"("id"),
  "name" text NOT NULL,
  "channel" text NOT NULL,
  "subject" text,
  "body" text NOT NULL,
  "status" text DEFAULT 'pending' NOT NULL,
  "decided_by" uuid REFERENCES "users"("id"),
  "decided_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "stack_templates_project_name" UNIQUE ("project_id", "name")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "stack_batches" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL REFERENCES "stack_projects"("id"),
  "kind" text NOT NULL,
  "channel" text NOT NULL,
  "label" text NOT NULL,
  "status" text DEFAULT 'pending' NOT NULL,
  "idempotency_key" text,
  "total" integer DEFAULT 0 NOT NULL,
  "cost_micros" bigint DEFAULT 0 NOT NULL,
  "sample_enc" text NOT NULL,
  "decided_by" uuid REFERENCES "users"("id"),
  "decided_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "stack_batches_project_idem" UNIQUE ("project_id", "idempotency_key")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "stack_batches_status_idx" ON "stack_batches" ("status", "created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "stack_messages" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL REFERENCES "stack_projects"("id"),
  "batch_id" uuid NOT NULL REFERENCES "stack_batches"("id"),
  "channel" text NOT NULL,
  "to_hash" text NOT NULL,
  "payload_enc" text NOT NULL,
  "status" text DEFAULT 'pending' NOT NULL,
  "segments" integer DEFAULT 1 NOT NULL,
  "cost_micros" bigint DEFAULT 0 NOT NULL,
  "provider_id" text,
  "error" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "sent_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "stack_messages_batch_idx" ON "stack_messages" ("batch_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "stack_messages_status_idx" ON "stack_messages" ("status", "created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "stack_suppressions" (
  "project_id" uuid NOT NULL REFERENCES "stack_projects"("id"),
  "channel" text NOT NULL,
  "address_hash" text NOT NULL,
  "reason" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "stack_suppressions_pk" PRIMARY KEY ("project_id", "channel", "address_hash")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "stack_usage" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL REFERENCES "stack_projects"("id"),
  "kind" text NOT NULL,
  "quantity" integer NOT NULL,
  "cost_micros" bigint NOT NULL,
  "ref" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "stack_usage_project_created" ON "stack_usage" ("project_id", "created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "stack_checkouts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL REFERENCES "stack_projects"("id"),
  "reference" text NOT NULL,
  "amount_cents" integer NOT NULL,
  "currency" text DEFAULT 'usd' NOT NULL,
  "status" text DEFAULT 'open' NOT NULL,
  "stripe_session_id" text UNIQUE,
  "url" text,
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "paid_at" timestamp with time zone,
  "notified_at" timestamp with time zone,
  CONSTRAINT "stack_checkouts_project_reference" UNIQUE ("project_id", "reference")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "stack_databases" (
  "project_id" uuid PRIMARY KEY NOT NULL REFERENCES "stack_projects"("id"),
  "neon_project_id" text NOT NULL,
  "uri_enc" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
