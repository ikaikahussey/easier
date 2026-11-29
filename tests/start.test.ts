import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { withSystem, withTenant, type Db } from "@/core/db/client";
import * as schema from "@/core/db/schema";
import { getEngagement } from "@/core/services/engagements";
import { listOrganizations } from "@/core/services/organizations";
import type { Actor } from "@/core/services/context";
import { attachStartDraft, claimStartDraft, discardStartDraft, findStartDraft, saveStartDraft } from "@/start";
import { intake990 } from "./fixtures";
import { freshDb, makeUser } from "./helpers/db";

let db: Db;
const answers = { org: { name: " Harbor Arts ", ein: "99-1234567" }, period: "2025-12-31", intake: intake990 };

beforeAll(async () => {
  db = await freshDb();
  process.env.PREPARER_OF_RECORD = "Rita Reyes, EA";
  process.env.P120_ENABLED = "1";
});

describe("start-first journey", () => {
  it("saves a visitor's answers encrypted, priced, and findable only by their token", async () => {
    const token = await saveStartDraft("form-990", answers);
    const draft = (await findStartDraft({ token }))!;
    expect(draft.org).toEqual({ name: "Harbor Arts", ein: "99-1234567" });
    expect(draft.period).toBe("2025-12-31");
    expect(draft.quote!.total).toBeGreaterThan(0);
    expect(await findStartDraft({ token: "not-the-token" })).toBeUndefined();
    expect(await findStartDraft({})).toBeUndefined();
    const [row] = await withSystem((tx) => tx.select().from(schema.startDrafts));
    expect(row!.payloadEnc).not.toContain("Harbor");
    expect(row!.tokenHash).not.toBe(token);
    // Saving again with the same token replaces the draft rather than adding one.
    expect(await saveStartDraft("form-990", { ...answers, org: { name: "Harbor Arts Inc" } }, token)).toBe(token);
    expect((await findStartDraft({ token }))!.org.name).toBe("Harbor Arts Inc");
    expect(await withSystem((tx) => tx.select().from(schema.startDrafts))).toHaveLength(1);
  });

  it("validates the same way the signed-in path does", async () => {
    await expect(saveStartDraft("nope", answers)).rejects.toThrow(/Unknown service/);
    await expect(saveStartDraft("form-990", { ...answers, org: { name: " " } })).rejects.toThrow(/Organization name/);
    await expect(saveStartDraft("form-990", { ...answers, org: { name: "X", ein: "12" } })).rejects.toThrow(/EIN/);
    await expect(saveStartDraft("form-990", { ...answers, period: "soon" })).rejects.toThrow(/invalid/);
    await expect(saveStartDraft("form-990", { ...answers, intake: {} })).rejects.toThrow();
    delete process.env.PREPARER_OF_RECORD;
    await expect(saveStartDraft("form-990", answers)).rejects.toThrow(/Opening soon/);
    process.env.PREPARER_OF_RECORD = "Rita Reyes, EA";
    process.env.P120_ENABLED = "0";
    await expect(saveStartDraft("part-120", { org: { name: "Ridgeback Air" } })).rejects.toThrow(/Not yet offered/);
    process.env.P120_ENABLED = "1";
  });

  it("creates the organization and engagement only once the account may onboard", async () => {
    const token = await saveStartDraft("form-990", { ...answers, org: { name: "Claim Org", ein: "991234567" } });
    const user = await makeUser(db, "claimer@x.org");
    await attachStartDraft(token, user.id);
    expect((await findStartDraft({ userId: user.id }))!.org.name).toBe("Claim Org");

    await expect(claimStartDraft({ ...user, emailVerified: false })).rejects.toThrow(/Confirm your email/);
    await expect(claimStartDraft({ ...user, emailVerified: true, termsAccepted: false })).rejects.toThrow(/Accept the terms/);
    expect(await listOrganizations(user)).toHaveLength(0);

    const dest = (await claimStartDraft({ ...user, emailVerified: true, termsAccepted: true }))!;
    expect(dest).toMatch(/^\/engagements\/[0-9a-f-]{36}$/);
    const orgs = await listOrganizations(user);
    expect(orgs.map((o) => o.name)).toEqual(["Claim Org"]);
    const engagement = await getEngagement(user, dest.split("/")[2]!);
    expect(engagement).toMatchObject({ product: "form-990", period: "2025-12-31", status: "awaiting_documents" });
    expect(engagement.quote.total).toBeGreaterThan(0);
    // The draft is gone, so a second visit does nothing.
    expect(await findStartDraft({ userId: user.id })).toBeUndefined();
    expect(await claimStartDraft(user)).toBeUndefined();
  });

  it("does not create the organization twice when the engagement step fails and is retried", async () => {
    const user = await makeUser(db, "retry@x.org");
    await attachStartDraft(await saveStartDraft("form-990", { ...answers, org: { name: "Retry Org" } }), user.id);
    delete process.env.PREPARER_OF_RECORD;
    await expect(claimStartDraft(user)).rejects.toThrow(/not taking engagements yet/);
    process.env.PREPARER_OF_RECORD = "Rita Reyes, EA";
    expect(await claimStartDraft(user)).toMatch(/^\/engagements\//);
    expect((await listOrganizations(user)).map((o) => o.name)).toEqual(["Retry Org"]);
  });

  it("opens a program desk for an organization with no engagement", async () => {
    const user = await makeUser(db, "dep@ridgeback.example");
    await attachStartDraft(await saveStartDraft("part-120", { org: { name: "Ridgeback Air" } }), user.id);
    const dest = (await claimStartDraft(user))!;
    const [org] = await listOrganizations(user);
    expect(dest).toBe(`/p120/${org!.id}`);
  });

  it("keeps one pending draft per account and never hands a draft to another account", async () => {
    const a = await makeUser(db, "a@x.org");
    const b = await makeUser(db, "b@x.org");
    const first = await saveStartDraft("part-120", { org: { name: "First" } });
    const second = await saveStartDraft("part-120", { org: { name: "Second" } });
    await attachStartDraft(first, a.id);
    await attachStartDraft(second, a.id);
    expect((await findStartDraft({ userId: a.id }))!.org.name).toBe("Second");
    // B presenting A's token gets nothing, and cannot attach it.
    expect(await findStartDraft({ token: second, userId: b.id })).toBeUndefined();
    await attachStartDraft(second, b.id);
    expect(await findStartDraft({ userId: b.id })).toBeUndefined();
    // An attached draft is no longer editable through the cookie token: saving starts a new one.
    expect(await saveStartDraft("part-120", { org: { name: "Third" } }, second)).not.toBe(second);
    await discardStartDraft(a.id);
    expect(await findStartDraft({ userId: a.id })).toBeUndefined();
    expect(await claimStartDraft(a)).toBeUndefined();
  });

  it("expires drafts and ignores staff", async () => {
    const token = await saveStartDraft("part-120", { org: { name: "Stale" } });
    await withSystem((tx) => tx.update(schema.startDrafts).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(schema.startDrafts.slug, "part-120")));
    expect(await findStartDraft({ token })).toBeUndefined();
    await saveStartDraft("part-120", { org: { name: "Fresh" } }); // saving purges expired rows
    const names = await withSystem((tx) => tx.select().from(schema.startDrafts).where(eq(schema.startDrafts.slug, "part-120")));
    expect(names).toHaveLength(1);
    const reviewer: Actor = await makeUser(db, "rev@easier.company", "reviewer");
    expect(await claimStartDraft(reviewer)).toBeUndefined();
  });

  it("app role cannot read saved starts", async () => {
    const user = await makeUser(db, "peek@x.org");
    const err = await withTenant({ userId: user.id, staff: true }, (tx) => tx.select().from(schema.startDrafts)).catch((e: Error) => e);
    expect(String((err as Error & { cause?: unknown }).cause)).toMatch(/permission denied/);
  });
});
