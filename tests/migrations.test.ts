import { readdirSync, readFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import * as schema from "@/core/db/schema";
import { missingColumns } from "@/core/db/schema-check";
import { freshDb } from "./helpers/db";

const drizzle = new URL("../drizzle/", import.meta.url);

describe("migrations", () => {
  it("are all in the journal, in strictly increasing order", () => {
    // The migrator silently skips an entry that is not newer than the last one applied.
    const { entries } = JSON.parse(readFileSync(new URL("meta/_journal.json", drizzle), "utf8")) as { entries: { tag: string; when: number }[] };
    expect(entries.map((e) => `${e.tag}.sql`)).toEqual(readdirSync(drizzle).filter((f) => f.endsWith(".sql")).sort());
    for (let i = 1; i < entries.length; i++) expect(entries[i]!.when, entries[i]!.tag).toBeGreaterThan(entries[i - 1]!.when);
  });

  it("produce every column the code uses, and the build check notices one that is missing", async () => {
    const db = await freshDb();
    const query = async (q: string) => ((await db.execute(sql.raw(q))) as unknown as { rows: unknown[] }).rows as { table_name: string; column_name: string }[];
    expect(await missingColumns(schema, query)).toEqual([]);
    await db.execute(sql`alter table users drop column password_hash`);
    expect(await missingColumns(schema, query)).toEqual(["users.password_hash"]);
    // The repair restores a database that skipped 0005 and can run where it did not.
    const repair = readFileSync(new URL("0013_repair_passwords.sql", drizzle), "utf8").split("--> statement-breakpoint");
    for (const statement of repair) await db.execute(sql.raw(statement));
    expect(await missingColumns(schema, query)).toEqual([]);
  });
});
