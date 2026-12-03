import { and, desc, eq, gte, isNull, sql } from "drizzle-orm";
import { randomToken, sha256 } from "@/core/crypto";
import { withSystem, type Tx } from "@/core/db/client";
import { stackKeys, stackProjects, stackUsage } from "@/core/db/schema";
import { ForbiddenError, NotFoundError, ValidationError, type Actor } from "@/core/services/context";
import { stackDeps } from "./deps";
import { monthStart, normalizePhone } from "./text";

export type Project = typeof stackProjects.$inferSelect;

/** Every project setting is the owner's call: only admins create projects, keys, and approvals. */
export function requireStackAdmin(actor: Actor) {
  if (actor.role !== "admin") throw new ForbiddenError("Admins only");
}

const SLUG = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: string) => UUID.test(v);

function validTimeZone(tz: string) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export interface ProjectSettings {
  name: string;
  monthlyCapCents: number;
  timeZone: string;
  smsFrom: string;
  emailFrom: string;
  postalAddress: string;
  webhookUrl: string;
  stripeAccount: string;
}

function checkSettings(s: Partial<ProjectSettings>) {
  const issues: string[] = [];
  const out: Partial<typeof stackProjects.$inferInsert> = {};
  const blank = (v: string) => (v.trim() ? v.trim() : null);
  if (s.name !== undefined) {
    if (!s.name.trim() || s.name.length > 80) issues.push("Name is required (80 characters at most).");
    out.name = s.name.trim();
  }
  if (s.monthlyCapCents !== undefined) {
    if (!Number.isInteger(s.monthlyCapCents) || s.monthlyCapCents < 0 || s.monthlyCapCents > 1_000_000) issues.push("The monthly cap must be between $0 and $10,000.");
    out.monthlyCapCents = s.monthlyCapCents;
  }
  if (s.timeZone !== undefined) {
    if (!validTimeZone(s.timeZone.trim())) issues.push("Time zone must be an IANA name such as Pacific/Honolulu.");
    out.timeZone = s.timeZone.trim();
  }
  if (s.smsFrom !== undefined) {
    const n = s.smsFrom.trim() ? normalizePhone(s.smsFrom) : null;
    if (n === undefined) issues.push("The texting number must be a US number.");
    out.smsFrom = n ?? null;
  }
  if (s.emailFrom !== undefined) {
    const v = blank(s.emailFrom);
    if (v && !/^(?:[^<>@\r\n]{1,60} <[^\s<>@]+@[^\s<>@]+\.[a-z0-9-]{2,}>|[^\s<>@]+@[^\s<>@]+\.[a-z0-9-]{2,})$/i.test(v))
      issues.push('The email sender must look like "Name <address@domain>".');
    out.emailFrom = v;
  }
  if (s.postalAddress !== undefined) {
    if (s.postalAddress.length > 200 || /[\r\n]/.test(s.postalAddress)) issues.push("The mailing address must be one line, 200 characters at most.");
    out.postalAddress = blank(s.postalAddress);
  }
  if (s.webhookUrl !== undefined) {
    const v = blank(s.webhookUrl);
    if (v) {
      let ok = false;
      try {
        const u = new URL(v);
        ok = u.protocol === "https:" || (stackDeps().env.NODE_ENV !== "production" && u.protocol === "http:" && u.hostname === "localhost");
      } catch {
        ok = false;
      }
      if (!ok) issues.push("The webhook address must start with https://.");
    }
    out.webhookUrl = v;
  }
  if (s.stripeAccount !== undefined) {
    const v = blank(s.stripeAccount);
    if (v && !/^acct_[A-Za-z0-9]{6,}$/.test(v)) issues.push("The Stripe account must look like acct_...");
    out.stripeAccount = v;
  }
  if (issues.length) throw new ValidationError(issues);
  return out;
}

export async function createProject(actor: Actor, input: { name: string; slug: string }): Promise<Project> {
  requireStackAdmin(actor);
  const slug = input.slug.trim().toLowerCase();
  if (!SLUG.test(slug)) throw new ValidationError(["The short name must be 3 to 40 lowercase letters, digits, or hyphens."]);
  const values = checkSettings({ name: input.name });
  return withSystem(async (tx) => {
    const [taken] = await tx.select({ id: stackProjects.id }).from(stackProjects).where(eq(stackProjects.slug, slug));
    if (taken) throw new ValidationError(["That short name is taken."]);
    const [row] = await tx
      .insert(stackProjects)
      .values({ slug, name: values.name!, ownerUserId: actor.id })
      .returning();
    return row!;
  });
}

export async function updateProject(actor: Actor, projectId: string, settings: Partial<ProjectSettings>): Promise<Project> {
  requireStackAdmin(actor);
  const values = checkSettings(settings);
  return withSystem(async (tx) => {
    const [row] = await tx.update(stackProjects).set(values).where(eq(stackProjects.id, projectId)).returning();
    if (!row) throw new NotFoundError("Project not found");
    return row;
  });
}

export async function listProjects(actor: Actor): Promise<Project[]> {
  requireStackAdmin(actor);
  return withSystem((tx) => tx.select().from(stackProjects).orderBy(stackProjects.createdAt));
}

export async function getProject(tx: Tx, projectId: string): Promise<Project> {
  const [row] = await tx.select().from(stackProjects).where(eq(stackProjects.id, projectId));
  if (!row) throw new NotFoundError("Project not found");
  return row;
}

// ── Keys ─────────────────────────────────────────────────────────────────────

const KEY_PREFIX = "esk_";

/** Returns the key once. Only its hash is stored, so a lost key is replaced, not recovered. */
export async function createKey(actor: Actor, projectId: string): Promise<{ id: string; key: string }> {
  requireStackAdmin(actor);
  const key = `${KEY_PREFIX}${randomToken()}`;
  return withSystem(async (tx) => {
    await getProject(tx, projectId);
    const [row] = await tx
      .insert(stackKeys)
      .values({ projectId, keyHash: sha256(key), hint: `${key.slice(0, 8)}…${key.slice(-4)}`, createdBy: actor.id })
      .returning({ id: stackKeys.id });
    return { id: row!.id, key };
  });
}

export async function revokeKey(actor: Actor, keyId: string): Promise<void> {
  requireStackAdmin(actor);
  await withSystem(async (tx) => {
    const [row] = await tx
      .update(stackKeys)
      .set({ revokedAt: stackDeps().now() })
      .where(and(eq(stackKeys.id, keyId), isNull(stackKeys.revokedAt)))
      .returning({ id: stackKeys.id });
    if (!row) throw new NotFoundError("Key not found");
  });
}

export async function listKeys(actor: Actor, projectId: string) {
  requireStackAdmin(actor);
  return withSystem((tx) =>
    tx
      .select({ id: stackKeys.id, hint: stackKeys.hint, createdAt: stackKeys.createdAt, revokedAt: stackKeys.revokedAt })
      .from(stackKeys)
      .where(eq(stackKeys.projectId, projectId))
      .orderBy(desc(stackKeys.createdAt)),
  );
}

/** The project a bearer key belongs to, or undefined. */
export async function authenticate(authorization: string | null): Promise<Project | undefined> {
  const m = /^Bearer\s+(esk_[A-Za-z0-9_-]{20,})$/.exec(authorization ?? "");
  if (!m) return undefined;
  return withSystem(async (tx) => {
    const [row] = await tx
      .select({ project: stackProjects })
      .from(stackKeys)
      .innerJoin(stackProjects, eq(stackProjects.id, stackKeys.projectId))
      .where(and(eq(stackKeys.keyHash, sha256(m[1]!)), isNull(stackKeys.revokedAt)));
    return row?.project;
  });
}

// ── Usage ────────────────────────────────────────────────────────────────────

export interface Usage {
  /** Email and texting spend this calendar month (UTC), in millionths of a dollar. Counts against the cap. */
  commsMicros: number;
  /** Easier Pay fees this month. Not capped: a cap must never stop a customer from paying. */
  payFeeMicros: number;
  emails: number;
  textSegments: number;
}

export async function monthUsage(tx: Tx, projectId: string, now: Date): Promise<Usage> {
  const rows = await tx
    .select({ kind: stackUsage.kind, quantity: sql<number>`coalesce(sum(${stackUsage.quantity}), 0)::int`, micros: sql<number>`coalesce(sum(${stackUsage.costMicros}), 0)::float8` })
    .from(stackUsage)
    .where(and(eq(stackUsage.projectId, projectId), gte(stackUsage.createdAt, monthStart(now))))
    .groupBy(stackUsage.kind);
  const of = (kind: string) => rows.find((r) => r.kind === kind) ?? { quantity: 0, micros: 0 };
  return {
    commsMicros: Number(of("email").micros) + Number(of("sms").micros),
    payFeeMicros: Number(of("pay_fee").micros),
    emails: Number(of("email").quantity),
    textSegments: Number(of("sms").quantity),
  };
}
