-- Orders for one-time work paid online. The buyer has no account; the order's page is found by
-- the hash of a token in its address. No card data is stored: payment happens on Easier Pay's page.
-- No grant to easier_app: only system (server) code reads or writes it.
CREATE TABLE IF NOT EXISTS "orders" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "token_hash" text NOT NULL UNIQUE,
  "offer" text NOT NULL,
  "amount_cents" integer NOT NULL,
  "company" text NOT NULL,
  "contact_name" text NOT NULL,
  "email" text NOT NULL,
  "headcount" integer NOT NULL,
  "status" text DEFAULT 'open' NOT NULL,
  "checkout_id" text,
  "paid_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "orders_checkout_idx" ON "orders" ("checkout_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "orders_created_idx" ON "orders" ("created_at");
