import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { withTenant, type Db } from "@/core/db/client";
import * as schema from "@/core/db/schema";
import { ForbiddenError, NotFoundError, principal, ValidationError, type Actor } from "@/core/services/context";
import { createOrganization } from "@/core/services/organizations";
import { createTrial, MAX_TRIAL_BYTES, readTrial, trialExists, updateTrial } from "@/core/services/trials";
import { setTrialCompany } from "@/core/services/company";
import { previewTrialBalance } from "@/products/preview";
import * as p120 from "@/programs/part-120/service";
import { termsHash } from "@/programs/part-120/terms";
import * as p135 from "@/programs/part-135/service";
import { readFileSync } from "node:fs";
import { freshDb, makeUser } from "./helpers/db";

const ORG = "trial";
const ZONE = "Pacific/Honolulu";
const NOW = new Date("2026-12-21T20:00:00Z");
const DAY = "2026-12-21";
const enrollment = () => ({ registrationKind: "a449", registrationRef: "A449", termsHash: termsHash(), signerName: "Kai", signerTitle: "DO" });

let db: Db;
let owner: Actor;
beforeAll(async () => {
  db = await freshDb();
  owner = await makeUser(db, "owner@trial.example");
});

async function crewedTrial() {
  const v = await p120.openTrial({ company: " Trial Air ", operation: "part135", timeZone: ZONE });
  const id = await p120.addPerson(v, ORG, { name: "Hana Kim", title: "Mechanic", functions: ["maintenance"] }, NOW);
  await expect(p120.assignDuty(v, ORG, id, { on: DAY }, NOW)).rejects.toThrow(p120.ClearanceError);
  const test = await p120.orderTest(v, ORG, { personId: id, reason: "pre_employment", substance: "drug", on: DAY }, NOW);
  await p120.recordResult(v, ORG, test, { result: "negative", verifiedOn: DAY, collectedOn: DAY }, NOW);
  await p120.recordPersonStep(v, ORG, id, { step: "consent", on: DAY }, NOW);
  await p120.recordPersonStep(v, ORG, id, { step: "asked", on: DAY }, NOW);
  await p120.recordPersonStep(v, ORG, id, { step: "no_prior_dot" }, NOW);
  await p120.assignDuty(v, ORG, id, { on: DAY }, NOW);
  await p120.runDraw(v, ORG, NOW, () => 0);
  return v;
}

describe("trial storage", () => {
  it("is reachable only with its token, for its program, until it expires", async () => {
    const v = await createTrial("part-120", { secret: "Hana Kim" });
    const [row] = await db.select().from(schema.trialDesks);
    expect(JSON.stringify(row)).not.toContain("Hana");
    expect(JSON.stringify(row)).not.toContain(v.trialToken);
    expect(await readTrial(v, "part-120")).toEqual({ secret: "Hana Kim" });
    await expect(readTrial(v, "part-135")).rejects.toThrow(NotFoundError);
    await expect(readTrial({ trialToken: "guess" }, "part-120")).rejects.toThrow(NotFoundError);
    await db.update(schema.trialDesks).set({ expiresAt: new Date(Date.now() - 1000) });
    expect(await trialExists(v, "part-120")).toBe(false);
    await createTrial("part-120", {}); // opening another removes the expired one
    expect(await db.select().from(schema.trialDesks)).toHaveLength(1);
  });

  it("refuses to grow without limit and saves nothing when a change fails", async () => {
    const v = await createTrial("part-120", { text: "small" });
    await expect(updateTrial<{ text: string }, void>(v, "part-120", async (d) => void (d.text = "x".repeat(MAX_TRIAL_BYTES)))).rejects.toThrow(ValidationError);
    expect(await readTrial(v, "part-120")).toEqual({ text: "small" });
  });

  it("is invisible to the restricted role", async () => {
    await expect(withTenant(principal(owner), (tx) => tx.select().from(schema.trialDesks))).rejects.toThrow();
  });
});

describe("Part 120 trial", () => {
  it("applies the same rules, then saves everything but practice draws", async () => {
    const v = await crewedTrial();
    const trial = (await p120.getDesk(v, ORG)).state!;
    expect(trial.draws).toHaveLength(1);
    expect(trial.tests.some((t) => t.drawId)).toBe(true);

    const org = await createOrganization(owner, { name: "Trial Air" });
    await expect(p120.saveTrial(owner, org.id, v, { ...enrollment(), termsHash: "stale" })).rejects.toThrow(/terms have changed/);
    await p120.saveTrial(owner, org.id, v, enrollment());
    const desk = await p120.getDesk(owner, org.id);
    expect(desk.isDer).toBe(true);
    expect(desk.state!.people).toEqual(trial.people);
    expect(desk.state!.tests).toEqual(trial.tests.filter((t) => !t.drawId));
    expect(desk.state!.draws).toEqual([]);
    expect(desk.state!.program.timeZone).toBe(ZONE);
    expect((await p120.recentLog(owner, org.id)).map((l) => l.type)).toContain("trial_records_saved");
    await expect(p120.getDesk(v, ORG)).rejects.toThrow(NotFoundError);
  });

  it("cannot be saved into someone else's organization, by staff, or over an existing program", async () => {
    const v = await crewedTrial();
    const org = await createOrganization(owner, { name: "Owned Air" });
    const other = await makeUser(db, "other@trial.example");
    const staff = await makeUser(db, "staff@trial.example", "admin");
    await expect(p120.saveTrial(other, org.id, v, enrollment())).rejects.toThrow(NotFoundError);
    await expect(p120.saveTrial(staff, org.id, v, enrollment())).rejects.toThrow(ForbiddenError);
    await p120.saveTrial(owner, org.id, v, enrollment());
    const second = await crewedTrial();
    await expect(p120.saveTrial(owner, org.id, second, enrollment())).rejects.toThrow(/already has/);
    expect((await p120.getDesk(second, ORG)).state!.people).toHaveLength(1); // a refused save keeps the trial
  });
});

describe("Part 135 trial", () => {
  it("saves pilots and items", async () => {
    const v = await p135.openTrial({ company: "Pilot Air", timeZone: ZONE });
    const item = await p135.addItem(v, ORG, { name: "Hazmat", months: 24 }, NOW);
    const pilot = await p135.addPilot(v, ORG, { name: "Kai", seat: "PIC" }, NOW);
    await p135.recordEntry(v, ORG, pilot, { item, date: DAY }, NOW);
    const trial = (await p135.getDesk(v, ORG)).state!;
    const org = await createOrganization(owner, { name: "Pilot Air" });
    await p135.saveTrial(owner, org.id, v);
    const { state } = await p135.getDesk(owner, org.id);
    expect(state!.pilots).toEqual(trial.pilots);
    expect(state!.items).toEqual(trial.items);
    const rows = await db.select().from(schema.p135Records).where(eq(schema.p135Records.orgId, org.id));
    expect(JSON.stringify(rows)).not.toContain("Kai");
  });
});

describe("trial company", () => {
  it("is required to open a desk, names it, and can be corrected", async () => {
    await expect(p120.openTrial({ operation: "part135", timeZone: ZONE })).rejects.toThrow(/Company is required/);
    await expect(p135.openTrial({ company: "  ", timeZone: ZONE })).rejects.toThrow(/Company is required/);
    await expect(p135.openTrial({ company: "x".repeat(201), timeZone: ZONE })).rejects.toThrow(/too long/);
    const v = await crewedTrial();
    expect(await p120.getDesk(v, ORG)).toMatchObject({ orgName: "Trial Air", company: "Trial Air" });
    await expect(setTrialCompany(v, "part-120", " ")).rejects.toThrow(/Company is required/);
    await setTrialCompany(v, "part-120", "Trial Air LLC");
    const desk = await p120.getDesk(v, ORG);
    expect(desk.orgName).toBe("Trial Air LLC");
    expect(desk.state!.people).toHaveLength(1);
  });

  it("can be added to a desk opened before the field existed", async () => {
    const v = await createTrial("part-135", { state: { program: { orgId: ORG, timeZone: ZONE }, pilots: [], items: [] }, log: [] });
    expect((await p135.getDesk(v, ORG)).orgName).toBe("Trial desk");
    await setTrialCompany(v, "part-135", "Older Air");
    expect((await p135.getDesk(v, ORG)).orgName).toBe("Older Air");
  });
});

describe("trial balance preview", () => {
  const csv = readFileSync(new URL("./fixtures/tb-990.csv", import.meta.url), "utf8");
  it("picks the form and price for Form 990 and leaves them out for books", async () => {
    const f = await previewTrialBalance("form-990", csv);
    expect(f.sections[0]).toMatchObject({ id: "form", fields: [{ label: "Form", value: "990" }, {}, {}, {}] });
    expect(f.price).toBe(1_950_00);
    const b = await previewTrialBalance("books", csv);
    expect(b.price).toBeUndefined();
    expect(b.sections.length).toBeGreaterThan(3);
    expect(b.findings.length).toBeGreaterThan(0);
  });
  it("explains a file it cannot read", async () => {
    await expect(previewTrialBalance("books", "nonsense")).rejects.toThrow(ValidationError);
    await expect(previewTrialBalance("payroll", csv)).rejects.toThrow(ValidationError);
  });
});
