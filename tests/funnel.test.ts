import { beforeEach, describe, expect, it } from "vitest";
import { withTenant, type Db } from "@/core/db/client";
import * as schema from "@/core/db/schema";
import { ForbiddenError, principal, type Actor } from "@/core/services/context";
import { countVisitor, funnelReport, isFunnelLine, type LineFunnel } from "@/core/services/funnel";
import { createOrganization } from "@/core/services/organizations";
import { recordInvoice } from "@/core/services/operations";
import { freshDb, makeUser } from "./helpers/db";

const NOW = new Date();
const DAY = 24 * 3600_000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);
const iso = (d: Date) => d.toISOString().slice(0, 10);

let db: Db;
let admin: Actor;
let client: Actor;
beforeEach(async () => {
  process.env.P120_ENABLED = "1";
  db = await freshDb();
  admin = await makeUser(db, "ada@funnel.example", "admin");
  client = await makeUser(db, "client@funnel.example");
});

const steps = (l: LineFunnel) => l.steps.map((s) => s.count);
const line = async (slug: string, days = 30) => (await funnelReport(admin, days, NOW)).lines.find((l) => l.slug === slug)!;

describe("visitor counts", () => {
  it("count an address once per step per day, and keep neither the address nor who it was", async () => {
    await countVisitor("part-120", "visit", "203.0.113.5", ago(1));
    await countVisitor("part-120", "visit", "203.0.113.5", NOW);
    await countVisitor("part-120", "visit", "203.0.113.5", NOW);
    await countVisitor("part-120", "visit", "203.0.113.6", NOW);
    await countVisitor("part-120", "try", "203.0.113.5", NOW);
    expect(await db.select().from(schema.funnelCounts).orderBy(schema.funnelCounts.day, schema.funnelCounts.step)).toEqual([
      { day: iso(ago(1)), line: "part-120", step: "visit", visitors: 1 },
      { day: iso(NOW), line: "part-120", step: "try", visitors: 1 },
      { day: iso(NOW), line: "part-120", step: "visit", visitors: 2 },
    ]);
    const hashes = await db.select().from(schema.throttleEvents);
    expect(JSON.stringify(hashes)).not.toContain("203.0.113");
  });

  it("drop address hashes after a day", async () => {
    await countVisitor("books", "visit", "203.0.113.5", ago(2));
    await countVisitor("books", "visit", "203.0.113.6", NOW);
    expect(await db.select().from(schema.throttleEvents)).toHaveLength(1);
  });

  it("accept only known products", () => {
    expect(["home", "part-120", "part-135", "form-990", "books"].every(isFunnelLine)).toBe(true);
    expect(isFunnelLine("anything")).toBe(false);
  });

  it("are invisible to the restricted role", async () => {
    await expect(withTenant(principal(client), (tx) => tx.select().from(schema.funnelCounts))).rejects.toThrow();
  });
});

describe("funnel report", () => {
  it("is for admins only", async () => {
    await expect(funnelReport(client, 30)).rejects.toThrow(ForbiddenError);
    await expect(funnelReport({ ...client, role: "reviewer" }, 30)).rejects.toThrow(ForbiddenError);
  });

  it("follows an order from visit to paid invoice", async () => {
    const org = await createOrganization(client, { name: "Funnel Org" });
    await countVisitor("form-990", "visit", "203.0.113.5", NOW);
    await countVisitor("form-990", "try", "203.0.113.5", NOW);
    const [e] = await db
      .insert(schema.engagements)
      .values({ orgId: org.id, product: "form-990", period: "2025-12-31", status: "in_review", intakeEnc: "x", quote: { tier: "Form 990", total: 195000 } })
      .returning();
    const log = (type: string, createdAt: Date) => db.insert(schema.events).values({ orgId: org.id, engagementId: e!.id, type, createdAt });
    // Sent back and resubmitted: one order submitted, not two.
    await log("status:submit", NOW);
    await log("status:request_changes", NOW);
    await log("status:submit", NOW);
    expect(steps(await line("form-990"))).toEqual([1, 1, 1, 1, 0, 0, 0]);

    await log("status:approve", NOW);
    await recordInvoice(admin, e!.id, { amount: "1950", issuedOn: iso(NOW) });
    expect(await line("form-990")).toMatchObject({ paidCents: 0 });
    await recordInvoice(admin, e!.id, { amount: "1950", issuedOn: iso(NOW), paidOn: iso(NOW) });
    const paid = await line("form-990");
    expect(steps(paid)).toEqual([1, 1, 1, 1, 1, 1, 1]);
    expect(paid.paidCents).toBe(195000);
    expect(steps(await line("books"))).toEqual([0, 0, 0, 0, 0, 0, 0]);
  });

  it("counts a step in the period it happened", async () => {
    const org = await createOrganization(client, { name: "Old Org" });
    await countVisitor("form-990", "visit", "203.0.113.5", ago(7));
    await countVisitor("form-990", "visit", "203.0.113.5", ago(6));
    const [e] = await db
      .insert(schema.engagements)
      .values({ orgId: org.id, product: "form-990", period: "2024-12-31", status: "in_review", intakeEnc: "x", quote: { tier: "Form 990", total: 100 }, createdAt: ago(20) })
      .returning();
    // First submitted before the period; the resubmission inside it is not a new order.
    for (const d of [20, 1]) await db.insert(schema.events).values({ orgId: org.id, engagementId: e!.id, type: "status:submit", createdAt: ago(d) });
    await recordInvoice(admin, e!.id, { amount: "1", issuedOn: iso(ago(10)), paidOn: iso(NOW) });
    expect(steps(await line("form-990", 7))).toEqual([1, 0, 0, 0, 0, 0, 1]);
    expect(steps(await line("form-990", 30))).toEqual([2, 0, 1, 1, 0, 1, 1]);
    expect((await funnelReport(admin, 7, NOW)).countingSince).toBe(iso(ago(7)));
  });

  it("counts client accounts, not staff, and ends a compliance desk at saved", async () => {
    const { site } = await funnelReport(admin, 30, NOW);
    expect(site.find((s) => s.label === "Created an account")!.count).toBe(1);
    const org = await createOrganization(client, { name: "Desk Org" });
    await db.insert(schema.p120Programs).values({ orgId: org.id, operation: "part135", registrationKind: "a449", registrationRef: "A449", derUserId: client.id, timeZone: "Pacific/Honolulu" });
    const desk = await line("part-120");
    expect(steps(desk)).toEqual([0, 0, 0, 1]);
    expect(desk.paidCents).toBeUndefined();
  });
});
