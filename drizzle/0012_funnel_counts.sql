-- Funnel counts: visitors per day at each step of a product that comes before an account.
-- Totals only; no row describes a person. Later steps are counted from the records themselves.
-- No grant to easier_app: only system (server) code reads or writes it.
CREATE TABLE IF NOT EXISTS "funnel_counts" (
  "day" date NOT NULL,
  "line" text NOT NULL,
  "step" text NOT NULL,
  "visitors" integer DEFAULT 0 NOT NULL,
  PRIMARY KEY ("day", "line", "step")
);
