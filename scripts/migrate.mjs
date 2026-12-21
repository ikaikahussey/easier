/** Apply SQL migrations to Neon during the Vercel build. Skips when no database is configured. */
import path from "node:path";
import { Pool, neonConfig } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-serverless";
import { migrate } from "drizzle-orm/neon-serverless/migrator";
import * as schema from "../src/core/db/schema.ts";
import { missingColumns } from "../src/core/db/schema-check.ts";

const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!url) {
  console.warn("[migrate] DATABASE_URL not set; skipping migrations");
  process.exit(0);
}
if (typeof WebSocket !== "undefined") neonConfig.webSocketConstructor = WebSocket;
const pool = new Pool({ connectionString: url });
await migrate(drizzle({ client: pool }), { migrationsFolder: path.join(import.meta.dirname, "..", "drizzle") });
// The migrator skips a migration whose journal timestamp is not newer than the last one applied,
// without saying so. Stop the build instead of deploying code the database cannot serve.
const missing = await missingColumns(schema, async (sql) => (await pool.query(sql)).rows);
await pool.end();
if (missing.length) {
  console.error(`[migrate] the database is missing ${missing.join(", ")}. A migration was skipped; add a new one that repeats it.`);
  process.exit(1);
}
console.log("[migrate] migrations applied");
