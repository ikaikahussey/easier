import { is } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";

/**
 * Columns the code expects that a database lacks, as "table.column". Empty when every migration
 * took effect. `scripts/migrate.mjs` loads this file directly during the Vercel build, so it
 * imports packages only.
 */
export async function missingColumns(
  schema: Record<string, unknown>,
  query: (sql: string) => Promise<{ table_name: string; column_name: string }[]>,
): Promise<string[]> {
  const rows = await query("select table_name, column_name from information_schema.columns where table_schema = 'public'");
  const found = new Set(rows.map((r) => `${r.table_name}.${r.column_name}`));
  return Object.values(schema)
    .filter((t): t is PgTable => is(t, PgTable))
    .map((t) => getTableConfig(t))
    .flatMap((t) => t.columns.map((c) => `${t.name}.${c.name}`))
    .filter((c) => !found.has(c));
}
