import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { withTenant, type Db } from "@/core/db/client";
import * as schema from "@/core/db/schema";
import { createOrganization } from "@/core/services/organizations";
import { NotFoundError, ValidationError, type Actor } from "@/core/services/context";
import { board } from "@/programs/part-135/rules";
import { addItem, addPilot, archiveItem, dueListCsv, enroll, getDesk, recentLog, recordEntry, setPilotArchived, setSeat } from "@/programs/part-135/service";
import { freshDb, makeUser } from "./helpers/db";

let db: Db;
let dana: Actor; // director of operations at Ridgeback
let luis: Actor; // second member at Ridgeback
let bob: Actor; // another operator
let rita: Actor; // easier.company reviewer
let org: string;
let other: string;

// Monday 2026-12-14, 09:30 in Honolulu.
const NOW = new Date("2026-12-14T19:30:00Z");
const desk = async (who: Actor = dana) => (await getDesk(who, org)).state!;

beforeAll(async () => {
  db = await freshDb();
  dana = await makeUser(db, "dana@ridgeback.example");
  luis = await makeUser(db, "luis@ridgeback.example");
  bob = await makeUser(db, "bob@other.example");
  rita = await makeUser(db, "rita@easier.company", "reviewer");
  org = (await createOrganization(dana, { name: "Ridgeback Air Charter" })).id;
  other = (await createOrganization(bob, { name: "Other Air" })).id;
  await db.insert(schema.memberships).values({ orgId: org, userId: luis.id, role: "member" });
});

describe("enrollment and access", () => {
  it("shows an organization that has not started to its members only", async () => {
    expect(await getDesk(dana, org)).toEqual({ orgName: "Ridgeback Air Charter" });
    await expect(getDesk(bob, org)).rejects.toThrow(NotFoundError);
    await expect(getDesk(rita, org)).rejects.toThrow(NotFoundError);
    await expect(addPilot(dana, org, { name: "Too Early", seat: "PIC" }, NOW)).rejects.toThrow(NotFoundError);
  });
  it("starts once, for members only, with a known time zone", async () => {
    await expect(enroll(dana, org, { timeZone: "Mars/Olympus" })).rejects.toThrow(/Time zone is not valid/);
    await expect(enroll(bob, org, { timeZone: "Pacific/Honolulu" })).rejects.toThrow(NotFoundError);
    await enroll(dana, org, { timeZone: "Pacific/Honolulu" });
    await expect(enroll(luis, org, { timeZone: "UTC" })).rejects.toThrow(/already has/);
    expect((await desk()).program.timeZone).toBe("Pacific/Honolulu");
  });
});

describe("pilots and entries", () => {
  let ana: string;
  let zed: string;
  let hazmat: string;

  it("adds pilots and validates them", async () => {
    await expect(addPilot(dana, org, { name: " ", seat: "PIC" }, NOW)).rejects.toThrow(/Pilot name is required/);
    await expect(addPilot(dana, org, { name: "Ana Reyes", seat: "captain" }, NOW)).rejects.toThrow(/Position is not valid/);
    ana = await addPilot(dana, org, { name: "Ana Reyes", seat: "PIC" }, NOW);
    zed = await addPilot(luis, org, { name: "Zed Young", seat: "SIC" }, NOW);
    expect((await desk(luis)).pilots.map((p) => p.name)).toEqual(["Ana Reyes", "Zed Young"]);
  });

  it("records, overrides and clears entries", async () => {
    await expect(recordEntry(dana, org, ana, { item: "nope", date: "2026-01-15" }, NOW)).rejects.toThrow(/Tracked item not found/);
    await expect(recordEntry(dana, org, ana, { item: "293b", date: "2026-02-31" }, NOW)).rejects.toThrow(/must be a date/);
    await expect(recordEntry(dana, org, ana, { item: "293b", date: "2026-12-15" }, NOW)).rejects.toThrow(/cannot be in the future/);
    await expect(recordEntry(dana, org, ana, { item: "293b", date: "2026-06-01", due: "2026-05-31" }, NOW)).rejects.toThrow(/cannot be before/);
    await recordEntry(dana, org, ana, { item: "293b", date: "2025-10-05" }, NOW);
    await recordEntry(dana, org, ana, { item: "297", date: "2026-05-20" }, NOW);
    await recordEntry(dana, org, ana, { item: "medical", date: "2027-06-30" }, NOW); // an expiry date may be in the future
    await recordEntry(dana, org, zed, { item: "293a", date: "2026-02-20", due: "2027-01-31" }, NOW);
    await recordEntry(dana, org, zed, { item: "recurrent", na: true }, NOW);
    let b = board(await desk(), "2026-12-14");
    expect(b.worst).toEqual({ [ana]: "overdue", [zed]: "upcoming" });
    expect(b.counts).toMatchObject({ overdue: 1, grace: 1, upcoming: 1 });

    await recordEntry(dana, org, ana, { item: "293b" }, NOW); // empty clears
    b = board(await desk(), "2026-12-14");
    expect(b.counts.overdue).toBe(0);
    expect((await desk()).pilots.find((p) => p.id === ana)!.entries["293b"]).toBeUndefined();
  });

  it("tracks the operator's own items", async () => {
    await expect(addItem(dana, org, { name: "Hazmat training", months: 1.5 }, NOW)).rejects.toThrow(ValidationError);
    await expect(addItem(dana, org, { name: "Hazmat training", months: 121 }, NOW)).rejects.toThrow(ValidationError);
    hazmat = await addItem(dana, org, { name: "Hazmat training", months: 24 }, NOW);
    await recordEntry(dana, org, zed, { item: hazmat, date: "2026-06-01" }, NOW);
    expect(board(await desk(), "2026-12-14").due.map((r) => `${r.def.name}:${r.standing.due}`)).toContain("Hazmat training:2028-06-30");
    await archiveItem(dana, org, hazmat, NOW);
    expect(board(await desk(), "2026-12-14").due.map((r) => r.def.name)).not.toContain("Hazmat training");
    await expect(recordEntry(dana, org, zed, { item: hazmat, date: "2026-06-02" }, NOW)).rejects.toThrow(/Tracked item not found/);
    await expect(archiveItem(dana, org, hazmat, NOW)).rejects.toThrow(/Tracked item not found/);
  });

  it("changes position, and archives and restores without deleting", async () => {
    await setSeat(dana, org, zed, { seat: "PIC" }, NOW);
    expect((await desk()).pilots.find((p) => p.id === zed)!.seat).toBe("PIC");
    await setPilotArchived(dana, org, zed, true, NOW);
    expect(board(await desk(), "2026-12-14").worst[zed]).toBeUndefined();
    expect((await desk()).pilots.find((p) => p.id === zed)!.archivedOn).toBe("2026-12-14");
    await setPilotArchived(dana, org, zed, false, NOW);
    expect(board(await desk(), "2026-12-14").worst[zed]).toBe("upcoming");
  });

  it("exports the due list", async () => {
    const csv = await dueListCsv(dana, org, NOW);
    expect(csv).toMatch(/^Pilot,Position,Item,Reference,Status,Due,Grace ends\r\n"Ana Reyes",PIC,"Instrument proficiency check","§135\.297","Grace month",2026-11-30,2026-12-31\r\n/);
  });

  it("keeps a log members can read", async () => {
    const types = (await recentLog(dana, org, 50)).map((l) => l.type);
    expect(types).toContain("enrolled");
    expect(types).toContain("entry_recorded");
    expect(types).toContain("pilot_archived");
  });

  it("denies other tenants and staff everywhere", async () => {
    for (const who of [bob, rita]) {
      await expect(getDesk(who, org)).rejects.toThrow(NotFoundError);
      await expect(addPilot(who, org, { name: "Intruder", seat: "PIC" }, NOW)).rejects.toThrow(NotFoundError);
      await expect(recordEntry(who, org, ana, { item: "293b", date: "2026-01-01" }, NOW)).rejects.toThrow(NotFoundError);
      await expect(dueListCsv(who, org, NOW)).rejects.toThrow(NotFoundError);
      expect(await recentLog(who, org)).toEqual([]);
    }
    // Bob's own desk cannot reach a Ridgeback pilot by id.
    await enroll(bob, other, { timeZone: "UTC" });
    await expect(recordEntry(bob, other, ana, { item: "293b", date: "2026-01-01" }, NOW)).rejects.toThrow(/Pilot not found/);
  });

  it("stores records sealed and blocks deletes and log edits for the restricted role", async () => {
    const rows = await db.select().from(schema.p135Records).where(eq(schema.p135Records.orgId, org));
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(r.dataEnc).not.toMatch(/Ana Reyes|Zed Young|Hazmat/);
    const p = { userId: dana.id, staff: false };
    await expect(withTenant(p, (tx) => tx.delete(schema.p135Records).where(eq(schema.p135Records.orgId, org)))).rejects.toThrow();
    await expect(withTenant(p, (tx) => tx.update(schema.p135Log).set({ type: "x" }).where(eq(schema.p135Log.orgId, org)))).rejects.toThrow();
    await expect(withTenant(p, (tx) => tx.update(schema.p135Programs).set({ timeZone: "UTC" }).where(eq(schema.p135Programs.orgId, org)))).rejects.toThrow();
  });
});
