import { and, count, eq, gte, inArray, lt, min, sql, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { withSystem, type Tx } from "../db/client";
import { deskPrograms, engagements, events, funnelCounts, organizations, p120Programs, p135Programs, throttleEvents, users, waitlist } from "../db/schema";
import { PRODUCTS } from "@/products";
import { activePrograms, PROGRAMS } from "@/programs";
import { FUEL_TANKS } from "@/programs/fuel-tanks/self-check";
import { throttleKey } from "./auth";
import { ForbiddenError, type Actor } from "./context";

/**
 * The funnel from first visit to paid invoice, for each product and program.
 *
 * Steps before an account exists are counted here as daily totals: nothing about the visitor,
 * and nothing they enter, is stored. Steps after that are counted from the records the service
 * keeps anyway (accounts, desks, engagements, invoices), so they cannot drift from them. Only
 * dates, statuses, and invoice amounts are read; no client content is opened.
 */
export const COUNTED_STEPS = ["visit", "try", "save", "ask"] as const;
export type CountedStep = (typeof COUNTED_STEPS)[number];
export const HOME = "home";

const DAY_MS = 24 * 3600_000;
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

export const isFunnelLine = (line: string) => line === HOME || line === FUEL_TANKS.slug || PRODUCTS.some((p) => p.slug === line) || PROGRAMS.some((p) => p.slug === line);

/**
 * Counts a visitor at a step, once per network address per UTC day. As with the abuse throttle,
 * only a hash of the address is kept, for one day. With no address (local development) every call counts.
 */
export async function countVisitor(line: string, step: CountedStep, address: string, now = new Date()): Promise<void> {
  const day = isoDay(now);
  await withSystem(async (tx) => {
    if (address) {
      await tx.delete(throttleEvents).where(lt(throttleEvents.createdAt, new Date(now.getTime() - DAY_MS)));
      const key = throttleKey(`funnel:${day}:${line}:${step}`, address);
      const [seen] = await tx.select({ id: throttleEvents.id }).from(throttleEvents).where(eq(throttleEvents.key, key)).limit(1);
      if (seen) return;
      await tx.insert(throttleEvents).values({ key, createdAt: now });
    }
    await tx
      .insert(funnelCounts)
      .values({ day, line, step, visitors: 1 })
      .onConflictDoUpdate({ target: [funnelCounts.day, funnelCounts.line, funnelCounts.step], set: { visitors: sql`${funnelCounts.visitors} + 1` } });
  });
}

export interface FunnelStep {
  label: string;
  count: number;
}

export interface LineFunnel {
  slug: string;
  name: string;
  steps: FunnelStep[];
  /** Money collected in the period; undefined for a program, which is priced but not billed yet. */
  paidCents?: number;
  /** Said under the steps, in place of the money collected. */
  note?: string;
}

export interface FunnelReport {
  /** First UTC day in the period. */
  since: string;
  /** First day any visitor was counted. Before it, the early steps are unknown rather than zero. */
  countingSince?: string;
  site: FunnelStep[];
  lines: LineFunnel[];
}

/** Each step counts what happened in the last `days` UTC days, today included. */
export async function funnelReport(actor: Actor, days: number, now = new Date()): Promise<FunnelReport> {
  if (actor.role !== "admin") throw new ForbiddenError("Only admins see the funnel");
  const since = isoDay(new Date(now.getTime() - (days - 1) * DAY_MS));
  const from = new Date(`${since}T00:00:00Z`);
  return withSystem(async (tx) => {
    const visitors = await tx
      .select({ line: funnelCounts.line, step: funnelCounts.step, n: sql<number>`sum(${funnelCounts.visitors})::int` })
      .from(funnelCounts)
      .where(gte(funnelCounts.day, since))
      .groupBy(funnelCounts.line, funnelCounts.step);
    const at = (line: string, step: CountedStep) => visitors.find((v) => v.line === line && v.step === step)?.n ?? 0;
    const [first] = await tx.select({ day: min(funnelCounts.day) }).from(funnelCounts);

    const client = eq(users.role, "client");
    const site = [
      { label: "Visited the home page", count: at(HOME, "visit") },
      { label: "Joined the waitlist or asked for access", count: await rows(tx, waitlist.createdAt, from) },
      { label: "Created an account", count: await rows(tx, users.createdAt, from, client) },
      { label: "Confirmed their email", count: await rows(tx, users.emailVerifiedAt, from, client) },
      { label: "Added an organization", count: await rows(tx, organizations.createdAt, from) },
    ];

    const saved: Record<string, number> = {
      "part-120": await rows(tx, p120Programs.createdAt, from),
      "part-135": await rows(tx, p135Programs.createdAt, from),
    };
    // Desks built from a definition share one table, counted by desk.
    const desks = await tx.select({ slug: deskPrograms.slug, n: count() }).from(deskPrograms).where(gte(deskPrograms.createdAt, from)).groupBy(deskPrograms.slug);
    for (const d of desks) saved[d.slug] = d.n;
    const programs = activePrograms().map((p): LineFunnel => ({
      slug: p.slug,
      name: p.name,
      steps: [
        { label: "Visited the page", count: at(p.slug, "visit") },
        { label: "Opened a trial desk", count: at(p.slug, "try") },
        { label: "Reached the save step", count: at(p.slug, "save") },
        { label: "Saved a desk to an organization", count: saved[p.slug] ?? 0 },
      ],
    }));

    const work = await tx.select({ id: engagements.id, product: engagements.product, createdAt: engagements.createdAt, invoice: engagements.invoice }).from(engagements);
    // The first time each engagement was submitted and approved; work sent back and resubmitted counts once.
    const reached = await tx
      .select({ id: events.engagementId, type: events.type, first: min(events.createdAt) })
      .from(events)
      .where(inArray(events.type, ["status:submit", "status:approve"]))
      .groupBy(events.engagementId, events.type);
    const inPeriod = (type: string) => new Set(reached.filter((r) => r.type === type && r.first && r.first >= from).map((r) => r.id));
    const submitted = inPeriod("status:submit");
    const approved = inPeriod("status:approve");
    const products = PRODUCTS.map((p): LineFunnel => {
      const own = work.filter((e) => e.product === p.slug);
      const paid = own.filter((e) => e.invoice?.paidOn && e.invoice.paidOn >= since);
      return {
        slug: p.slug,
        name: p.name,
        steps: [
          { label: "Visited the page", count: at(p.slug, "visit") },
          { label: "Previewed a trial balance", count: at(p.slug, "try") },
          { label: "Started an order", count: own.filter((e) => e.createdAt >= from).length },
          { label: "Submitted it for review", count: own.filter((e) => submitted.has(e.id)).length },
          { label: "Signed by the reviewer", count: own.filter((e) => approved.has(e.id)).length },
          { label: "Invoiced", count: own.filter((e) => e.invoice && e.invoice.issuedOn >= since).length },
          { label: "Paid", count: paid.length },
        ],
        paidCents: paid.reduce((t, e) => t + e.invoice!.amountCents, 0),
      };
    });
    const fuelTanks: LineFunnel = {
      ...FUEL_TANKS,
      steps: [
        { label: "Visited the page", count: at(FUEL_TANKS.slug, "visit") },
        { label: "Finished the self-check", count: at(FUEL_TANKS.slug, "try") },
        { label: "Asked to be contacted", count: at(FUEL_TANKS.slug, "ask") },
      ],
      note: "No purchase step: this service does not exist yet.",
    };
    return { since, countingSince: first?.day ?? undefined, site, lines: [...programs, ...products, fuelTanks] };
  });
}

/** Rows whose timestamp falls in the period. */
async function rows(tx: Tx, column: PgColumn, from: Date, where?: SQL): Promise<number> {
  const [r] = await tx
    .select({ n: count() })
    .from(column.table)
    .where(and(gte(column, from), where));
  return r?.n ?? 0;
}
