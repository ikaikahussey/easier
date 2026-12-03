import { eq } from "drizzle-orm";
import { openSystem, sealSystem } from "@/core/crypto";
import { withSystem } from "@/core/db/client";
import { stackDatabases } from "@/core/db/schema";
import type { Project } from "./projects";
import { neonCreateProject } from "./providers";

/**
 * Easier Data. Each project gets its own Postgres (a separate Neon project), so one app's
 * records share nothing with another's or with easier.company's own database. The connection
 * string is stored sealed and handed only to the holder of the project's key.
 */

const context = (projectId: string) => `stack:${projectId}:database`;

export async function getDatabase(project: Project): Promise<{ connectionString: string } | undefined> {
  const [row] = await withSystem((tx) => tx.select().from(stackDatabases).where(eq(stackDatabases.projectId, project.id)));
  return row ? { connectionString: openSystem<string>(row.uriEnc, context(project.id)) } : undefined;
}

/** Creates the project's database if it has none. Returns the same database every time after. */
export async function provisionDatabase(project: Project): Promise<{ connectionString: string; created: boolean }> {
  const existing = await getDatabase(project);
  if (existing) return { ...existing, created: false };
  const made = await neonCreateProject(`stack-${project.slug}`);
  const stored = await withSystem(async (tx) => {
    await tx
      .insert(stackDatabases)
      .values({ projectId: project.id, neonProjectId: made.id, uriEnc: sealSystem(made.uri, context(project.id)) })
      .onConflictDoNothing();
    const [row] = await tx.select().from(stackDatabases).where(eq(stackDatabases.projectId, project.id));
    return row!;
  });
  // Two requests raced: the first one's database is the project's. The second stays in Neon, unused.
  if (stored.neonProjectId !== made.id) console.warn(`[stack] unused Neon project ${made.id} for ${project.slug}; delete it in Neon`);
  return { connectionString: openSystem<string>(stored.uriEnc, context(project.id)), created: stored.neonProjectId === made.id };
}
