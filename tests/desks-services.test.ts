import { beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { withSystem, withTenant, type Db } from "@/core/db/client";
import * as schema from "@/core/db/schema";
import { createOrganization } from "@/core/services/organizations";
import { NotFoundError, ValidationError, type Actor } from "@/core/services/context";
import { board, orgOf } from "@/programs/desks/rules";
import {
  addItem,
  addQuestion,
  addSubject,
  archiveItem,
  assignTest,
  certifyTest,
  createLink,
  dueListCsv,
  enroll,
  getDesk,
  linkDesk,
  linkToken,
  openLink,
  openTrial,
  recentLog,
  recordCompletion,
  recordTraining,
  revokeLink,
  saveTrial,
  setArchived,
  setChoice,
  setDue,
  setFiscalYearEnd,
  setNotApplicable,
  submitByLink,
  submitTest,
  takerViewFor,
  withdrawTest,
} from "@/programs/desks/service";
import { findDesk } from "@/programs/desks";
import { freshDb, makeUser } from "./helpers/db";

let db: Db;
let dana: Actor; // office manager at Hilo Dental
let luis: Actor; // second member
let bob: Actor; // another client
let rita: Actor; // easier.company reviewer
let org: string;
let other: string;

const SLUG = "office-safety";
const TANKS = "tank-inspections";
// Wednesday 2026-12-30, 09:00 in Honolulu.
const NOW = new Date("2026-12-30T19:00:00Z");
const state = async (who: Actor = dana, slug = SLUG) => (await getDesk(who, slug, org)).state!;
const the = async (id: string, slug = SLUG) => (await state(dana, slug)).subjects.find((x) => x.id === id)!;
const test = async (id: string) => (await state()).tests.find((t) => t.id === id)!;
const right = async (id: string) => (await test(id)).questions.map((q) => String(q.answer));
const sign = { by: "Dr. Mia Tanaka", title: "Dentist", attested: true };

beforeAll(async () => {
  db = await freshDb();
  dana = await makeUser(db, "dana@hilodental.example");
  luis = await makeUser(db, "luis@hilodental.example");
  bob = await makeUser(db, "bob@other.example");
  rita = await makeUser(db, "rita@easier.company", "reviewer");
  org = (await createOrganization(dana, { name: "Hilo Dental" })).id;
  other = (await createOrganization(bob, { name: "Other Office" })).id;
  await db.insert(schema.memberships).values({ orgId: org, userId: luis.id, role: "member" });
});

describe("enrollment and access", () => {
  it("shows a desk that has not started to members only, and knows only real desks", async () => {
    expect(await getDesk(dana, SLUG, org)).toEqual({ orgName: "Hilo Dental" });
    await expect(getDesk(bob, SLUG, org)).rejects.toThrow(NotFoundError);
    await expect(getDesk(rita, SLUG, org)).rejects.toThrow(NotFoundError);
    await expect(getDesk(dana, "no-such-desk", org)).rejects.toThrow(NotFoundError);
    await expect(addSubject(dana, SLUG, org, { kind: "person", name: "Too Early" }, NOW)).rejects.toThrow(NotFoundError);
  });
  it("starts once per desk, for members only, with a record for the organization itself", async () => {
    await expect(enroll(dana, SLUG, org, { timeZone: "Mars/Olympus" }, NOW)).rejects.toThrow(/Time zone is not valid/);
    await expect(enroll(bob, SLUG, org, { timeZone: "Pacific/Honolulu" }, NOW)).rejects.toThrow(NotFoundError);
    await enroll(dana, SLUG, org, { timeZone: "Pacific/Honolulu" }, NOW);
    await expect(enroll(luis, SLUG, org, { timeZone: "UTC" }, NOW)).rejects.toThrow(/already has/);
    const s = await state();
    expect(s.program).toEqual({ orgId: org, slug: SLUG, timeZone: "Pacific/Honolulu" });
    expect(orgOf(s)).toMatchObject({ kind: "org", name: "Hilo Dental", addedOn: "2026-12-30" });
    // A second desk for the same organization is separate.
    await enroll(dana, TANKS, org, { timeZone: "Pacific/Honolulu" }, NOW);
    expect((await state(dana, TANKS)).subjects).toHaveLength(1);
  });
  it("is closed to other tenants and to staff, in the service and in the database", async () => {
    const s = await state();
    const orgRecord = orgOf(s)!.id;
    for (const who of [bob, rita]) {
      await expect(getDesk(who, SLUG, org)).rejects.toThrow(NotFoundError);
      await expect(recordCompletion(who, SLUG, org, orgRecord, { duty: "exposure-plan", date: "2026-12-30", ...sign }, NOW)).rejects.toThrow(NotFoundError);
      await expect(dueListCsv(who, SLUG, org, NOW)).rejects.toThrow(NotFoundError);
      const rows = await withTenant({ userId: who.id, staff: who.role !== "client" }, (tx) => tx.select().from(schema.deskRecords).where(eq(schema.deskRecords.orgId, org)));
      expect(rows).toEqual([]);
      const programs = await withTenant({ userId: who.id, staff: who.role !== "client" }, (tx) => tx.select().from(schema.deskPrograms).where(eq(schema.deskPrograms.orgId, org)));
      expect(programs).toEqual([]);
    }
  });
  it("stores every record sealed, and lets the restricted role neither delete records nor rewrite the log", async () => {
    const rows = await withSystem((tx) => tx.select().from(schema.deskRecords).where(eq(schema.deskRecords.orgId, org)));
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(r.dataEnc).not.toContain("Hilo Dental");
    await expect(withTenant({ userId: dana.id, staff: false }, (tx) => tx.delete(schema.deskRecords).where(eq(schema.deskRecords.orgId, org)))).rejects.toThrow();
    await expect(withTenant({ userId: dana.id, staff: false }, (tx) => tx.update(schema.deskLog).set({ type: "x" }).where(eq(schema.deskLog.orgId, org)))).rejects.toThrow();
    await expect(withTenant({ userId: dana.id, staff: false }, (tx) => tx.update(schema.deskPrograms).set({ timeZone: "UTC" }).where(eq(schema.deskPrograms.orgId, org)))).rejects.toThrow();
  });
});

describe("duties", () => {
  it("records a signed completion and works out the next due date", async () => {
    const id = orgOf(await state())!.id;
    await expect(recordCompletion(dana, SLUG, org, id, { duty: "exposure-plan", date: "2027-01-05", ...sign }, NOW)).rejects.toThrow(/cannot be in the future/);
    await expect(recordCompletion(dana, SLUG, org, id, { duty: "exposure-plan", date: "2026-12-29", by: "Dr. Mia Tanaka", title: "Dentist" }, NOW)).rejects.toThrow(/must confirm the statement/);
    await expect(recordCompletion(dana, SLUG, org, id, { duty: "exposure-plan", date: "2026-12-29", by: "Dr. Mia Tanaka", attested: true }, NOW)).rejects.toThrow(/Signer's title is required/);
    await expect(recordCompletion(dana, SLUG, org, id, { duty: "no-such", date: "2026-12-29", ...sign }, NOW)).rejects.toThrow(/Item not found/);
    await recordCompletion(dana, SLUG, org, id, { duty: "exposure-plan", date: "2026-12-29", ...sign, note: "Added the new sterilizer" }, NOW);
    const s = await state();
    expect(orgOf(s)!.duties["exposure-plan"]!.history).toEqual([{ date: "2026-12-29", by: "Dr. Mia Tanaka", title: "Dentist", attested: true, note: "Added the new sterilizer" }]);
    const b = board(findDesk(SLUG)!, s, "2026-12-30");
    expect(b.rows.find((r) => r.key === "exposure-plan")!.standing).toMatchObject({ status: "current", due: "2027-12-29" });
  });
  it("refuses text that looks like a Social Security number", async () => {
    const id = orgOf(await state())!.id;
    await expect(recordCompletion(dana, SLUG, org, id, { duty: "risk-analysis", date: "2026-12-29", by: "Dana", note: "SSN 123-45-6789 on file" }, NOW)).rejects.toThrow(/Social Security number/);
    await expect(addSubject(dana, SLUG, org, { kind: "person", name: "Ana 123 45 6789" }, NOW)).rejects.toThrow(/Social Security number/);
  });
  it("takes a due date, a reason it does not apply, and the organization's own deadlines", async () => {
    const id = orgOf(await state())!.id;
    await setDue(dana, SLUG, org, id, { duty: "risk-analysis", due: "2027-02-15" }, NOW);
    expect(orgOf(await state())!.duties["risk-analysis"]).toEqual({ history: [], due: "2027-02-15" });
    await setDue(dana, SLUG, org, id, { duty: "risk-analysis", due: "" }, NOW);
    expect(orgOf(await state())!.duties["risk-analysis"]).toEqual({ history: [] });
    await expect(setNotApplicable(dana, SLUG, org, id, { duty: "evaluation" }, NOW)).rejects.toThrow(/Reason is required/);
    await setNotApplicable(dana, SLUG, org, id, { duty: "evaluation", reason: "No electronic records" }, NOW);
    await expect(recordCompletion(dana, SLUG, org, id, { duty: "evaluation", date: "2026-12-29", by: "Dana" }, NOW)).rejects.toThrow(/not applicable/);
    await setNotApplicable(dana, SLUG, org, id, { duty: "evaluation", clear: true }, NOW);
    expect(orgOf(await state())!.duties.evaluation).toEqual({ history: [] });

    await expect(addItem(dana, SLUG, org, { name: "X-ray registration", months: 500, due: "2027-03-01" }, NOW)).rejects.toThrow(/Months must be/);
    const item = await addItem(dana, SLUG, org, { name: "X-ray registration", months: 24, due: "2027-03-01" }, NOW);
    await recordCompletion(luis, SLUG, org, id, { duty: `own:${item}`, date: "2026-12-30", by: "Luis" }, NOW);
    expect(orgOf(await state())!.duties[`own:${item}`]).toMatchObject({ due: "2029-03-01", history: [{ covers: "2027-03-01" }] });
    await archiveItem(dana, SLUG, org, item, NOW);
    await expect(recordCompletion(dana, SLUG, org, id, { duty: `own:${item}`, date: "2026-12-30", by: "Dana" }, NOW)).rejects.toThrow(/Item not found/);
  });
  it("keeps units, their schedules and the fiscal year on a desk that has them", async () => {
    await expect(addSubject(dana, SLUG, org, { kind: "unit", name: "Annex" }, NOW)).rejects.toThrow(/does not keep that kind/);
    const site = await addSubject(dana, TANKS, org, { kind: "unit", name: "Kailua station", detail: "75-5660 Palani Rd" }, NOW);
    await recordCompletion(dana, TANKS, org, site, { duty: "walk-30", date: "2026-12-28", by: "Sam", title: "Class B operator", attested: true }, NOW);
    const s = await state(dana, TANKS);
    expect(board(findDesk(TANKS)!, s, "2026-12-30").rows.find((r) => r.key === "walk-30")!.standing.due).toBe("2027-01-27");
    await expect(setChoice(dana, TANKS, org, site, { duty: "walk-30", choice: "quarterly" }, NOW)).rejects.toThrow(/Choose one of the schedules/);
    await expect(setFiscalYearEnd(dana, TANKS, org, { month: 13 }, NOW)).rejects.toThrow(/Choose the month/);
    await setFiscalYearEnd(dana, TANKS, org, { month: 6 }, NOW);
    expect(orgOf(await state(dana, TANKS))!.fiscalYearEnd).toBe(6);
    await setArchived(dana, TANKS, org, site, true, NOW);
    await expect(recordCompletion(dana, TANKS, org, site, { duty: "walk-30", date: "2026-12-29", by: "Sam", title: "B", attested: true }, NOW)).rejects.toThrow(/archived/);
    await setArchived(dana, TANKS, org, site, false, NOW);
    await expect(setArchived(dana, TANKS, org, orgOf(await state(dana, TANKS))!.id, true, NOW)).rejects.toThrow(/cannot be archived/);
    expect(await dueListCsv(dana, TANKS, org, NOW)).toContain("Kailua station,30-day walkthrough");
  });
});

describe("written tests and the test-taker's link", () => {
  let ana: string;
  let kai: string;
  let anas: string;

  it("assigns one test per course at a time, to people only", async () => {
    ana = await addSubject(dana, SLUG, org, { kind: "person", name: "Ana Reyes", detail: "Hygienist" }, NOW);
    kai = await addSubject(dana, SLUG, org, { kind: "person", name: "Kai Mahoe" }, NOW);
    await expect(assignTest(dana, SLUG, org, orgOf(await state())!.id, { course: "bloodborne-pathogens" }, NOW)).rejects.toThrow(/cannot be given a test/);
    await expect(assignTest(dana, SLUG, org, ana, { course: "nope" }, NOW)).rejects.toThrow(/Course not found/);
    await expect(assignTest(dana, SLUG, org, ana, { course: "bloodborne-pathogens", passMark: 0 }, NOW)).rejects.toThrow(/Pass mark/);
    await addQuestion(dana, SLUG, org, { course: "bloodborne-pathogens", text: "Where is our sharps container kept?", correct: "In each operatory", wrong: ["At the front desk"], why: "See the exposure control plan." }, NOW);
    anas = await assignTest(dana, SLUG, org, ana, { course: "bloodborne-pathogens" }, NOW);
    await expect(assignTest(dana, SLUG, org, ana, { course: "bloodborne-pathogens" }, NOW)).rejects.toThrow(/already has a test/);
    await assignTest(dana, SLUG, org, ana, { course: "patient-privacy" }, NOW); // another course is separate
    expect((await test(anas)).questions).toHaveLength(11);
  });

  it("gives the test-taker their own page and nothing else through a private link", async () => {
    await createLink(dana, SLUG, org, ana, NOW);
    const token = linkToken((await state()).program, await the(ana), "2026-12-30")!;
    expect(linkDesk(token)).toBe(SLUG);
    const page = await openLink(token, NOW);
    expect(page).toMatchObject({ orgName: "Hilo Dental", name: "Ana Reyes", deskName: "Dental and Medical Office Desk" });
    expect(page.tests.map((t) => t.status)).toEqual(["assigned", "assigned"]);
    const sent = JSON.stringify(page);
    expect(sent).not.toContain('"answer"');
    expect(sent).not.toContain("Kai Mahoe");
    expect(sent).not.toContain("Dr. Mia Tanaka");
    expect(sent).not.toContain("Added the new sterilizer");
    // The same view, built the same way, for a test taken on the office's own device.
    expect(await takerViewFor(dana, SLUG, org, ana, NOW)).toEqual(page);
  });

  it("scores a submission on the server, once, and only for the link's own person", async () => {
    const token = linkToken((await state()).program, await the(ana), "2026-12-30")!;
    const kais = await assignTest(dana, SLUG, org, kai, { course: "bloodborne-pathogens" }, NOW);
    await expect(submitByLink(token, kais, { given: await right(kais), statement: true }, NOW)).rejects.toThrow(/Test not found/);
    const answers = await right(anas);
    await expect(submitByLink(token, anas, { given: answers }, NOW)).rejects.toThrow(/Confirm that you are the person named/);
    await expect(submitByLink(token, anas, { given: answers.slice(1), statement: true }, NOW)).rejects.toThrow(/Answer question 11/);
    await expect(submitByLink(token, anas, { given: ["9", ...answers.slice(1)], statement: true }, NOW)).rejects.toThrow(/Answer question 1/);
    const oneWrong = [String((Number(answers[0]) + 1) % 4), ...answers.slice(1)];
    await submitByLink(token, anas, { given: oneWrong, statement: true }, NOW);
    expect(await test(anas)).toMatchObject({ status: "submitted", score: 90, statement: true, submittedOn: "2026-12-30" });
    await expect(submitByLink(token, anas, { given: answers, statement: true }, NOW)).rejects.toThrow(/already submitted/);
    const page = await openLink(token, NOW);
    const taken = page.tests.find((t) => t.id === anas)!;
    expect(taken.questions).toBeUndefined();
    expect(taken.missed).toHaveLength(1);
    // A test below the pass mark fails and frees the person for another.
    await submitTest(dana, SLUG, org, kai, kais, { given: (await right(kais)).map((a) => String((Number(a) + 1) % 2)), statement: true }, NOW);
    expect((await test(kais)).status).toBe("failed");
    await withdrawTest(dana, SLUG, org, await assignTest(dana, SLUG, org, kai, { course: "bloodborne-pathogens" }, NOW), NOW);
  });

  it("records the training only when the named person certifies the passed test", async () => {
    expect((await the(ana)).training["bloodborne-pathogens"]).toBeUndefined();
    await expect(certifyTest(dana, SLUG, org, anas, { by: "Ana Reyes", title: "Hygienist", attested: true, date: "2026-12-30" }, NOW)).rejects.toThrow(/cannot certify their own/);
    // Found by the beta testers: capitals, extra spaces or a period got past the check.
    for (const by of ["ANA REYES", "Ana  Reyes", "ana reyes.", " Ana Reyes ", "A n a R e y e s", "A.n.a R,e,y,e,s"]) await expect(certifyTest(dana, SLUG, org, anas, { by, title: "Hygienist", attested: true, date: "2026-12-30" }, NOW)).rejects.toThrow(/cannot certify their own/);
    await expect(certifyTest(dana, SLUG, org, anas, { by: "Dr. Mia Tanaka", title: "Dentist", date: "2026-12-30" }, NOW)).rejects.toThrow(/must confirm the statement/);
    await expect(certifyTest(dana, SLUG, org, anas, { ...sign, date: "2026-12-29" }, NOW)).rejects.toThrow(/before the test was submitted/);
    await certifyTest(dana, SLUG, org, anas, { ...sign, date: "2026-12-30" }, NOW);
    expect(await test(anas)).toMatchObject({ status: "certified", certifiedBy: { name: "Dr. Mia Tanaka", title: "Dentist" }, completedOn: "2026-12-30" });
    expect((await the(ana)).training["bloodborne-pathogens"]).toEqual([{ date: "2026-12-30", by: "Dr. Mia Tanaka", title: "Dentist", attested: true, test: anas }]);
    await expect(certifyTest(dana, SLUG, org, anas, { ...sign, date: "2026-12-30" }, NOW)).rejects.toThrow(/Only a passed test/);
    // Training given another way is recorded with the same signature.
    await expect(recordTraining(dana, SLUG, org, kai, { course: "patient-privacy", date: "2026-12-20", by: "Dana Cho", title: "Privacy official" }, NOW)).rejects.toThrow(/must confirm/);
    await recordTraining(dana, SLUG, org, kai, { course: "patient-privacy", date: "2026-12-20", by: "Dana Cho", title: "Privacy official", attested: true }, NOW);
    expect((await the(kai)).training["patient-privacy"]).toHaveLength(1);
  });

  it("stops a link that is altered, expired, replaced, turned off, archived, or whose maker has left", async () => {
    const token = linkToken((await state()).program, await the(ana), "2026-12-30")!;
    await expect(openLink(`${token}x`, NOW)).rejects.toThrow(NotFoundError);
    await expect(openLink("not-a-token", NOW)).rejects.toThrow(NotFoundError);
    await openLink(token, new Date("2027-01-29T19:00:00Z")); // day 30
    await expect(openLink(token, new Date("2027-01-30T19:00:00Z"))).rejects.toThrow(NotFoundError); // expired
    await createLink(dana, SLUG, org, ana, NOW);
    await expect(openLink(token, NOW)).rejects.toThrow(NotFoundError); // replaced
    const next = linkToken((await state()).program, await the(ana), "2026-12-30")!;
    await revokeLink(dana, SLUG, org, ana, NOW);
    await expect(openLink(next, NOW)).rejects.toThrow(NotFoundError);
    expect(linkToken((await state()).program, await the(ana), "2026-12-30")).toBeUndefined();

    await createLink(luis, SLUG, org, kai, NOW);
    const kais = linkToken((await state()).program, await the(kai), "2026-12-30")!;
    await openLink(kais, NOW);
    await setArchived(dana, SLUG, org, kai, true, NOW);
    await expect(openLink(kais, NOW)).rejects.toThrow(NotFoundError);
    await setArchived(dana, SLUG, org, kai, false, NOW);
    await expect(openLink(kais, NOW)).rejects.toThrow(NotFoundError); // archiving ended it for good

    await createLink(luis, SLUG, org, kai, NOW);
    const made = linkToken((await state()).program, await the(kai), "2026-12-30")!;
    await openLink(made, NOW);
    await db.delete(schema.memberships).where(and(eq(schema.memberships.orgId, org), eq(schema.memberships.userId, luis.id)));
    await expect(openLink(made, NOW)).rejects.toThrow(NotFoundError);
    await db.insert(schema.memberships).values({ orgId: org, userId: luis.id, role: "member" });
  });

  it("keeps an append-only log of what was done", async () => {
    const log = await recentLog(dana, SLUG, org, 50);
    expect(log.map((l) => l.type)).toEqual(expect.arrayContaining(["enrolled", "completion_recorded", "test_assigned", "test_submitted", "test_certified", "link_created", "link_revoked"]));
    await expect(recentLog(bob, SLUG, org)).resolves.toEqual([]);
  });
});

describe("trial desks", () => {
  it("runs the same desk with no account, without links or export, and saves it to an organization", async () => {
    await expect(openTrial(SLUG, { company: " ", timeZone: "UTC" }, NOW)).rejects.toThrow(ValidationError);
    const visitor = await openTrial("driver-files", { company: "Kona Hauling", timeZone: "Pacific/Honolulu" }, NOW);
    const driver = await addSubject(visitor, "driver-files", "trial", { kind: "unit", name: "T. K." }, NOW);
    await recordCompletion(visitor, "driver-files", "trial", driver, { duty: "medical", date: "2026-06-01", by: "Owner" }, NOW);
    const trial = await getDesk(visitor, "driver-files", "trial");
    expect(trial).toMatchObject({ orgName: "Kona Hauling", company: "Kona Hauling" });
    expect(board(findDesk("driver-files")!, trial.state!, "2026-12-30").rows.find((r) => r.key === "medical")!.standing.due).toBe("2028-06-01");
    expect((await recentLog(visitor, "driver-files", "trial")).map((l) => l.type)).toEqual(["completion_recorded", "subject_added"]);
    // The trial is one desk: another desk's address does not open it.
    await expect(getDesk(visitor, SLUG, "trial")).rejects.toThrow(NotFoundError);

    await saveTrial(bob, "driver-files", other, visitor, NOW);
    const saved = (await getDesk(bob, "driver-files", other)).state!;
    expect(saved.subjects.map((x) => x.name)).toEqual(["Kona Hauling", "T. K."]);
    expect(saved.subjects[1]!.duties.medical!.history).toHaveLength(1);
    await expect(getDesk(visitor, "driver-files", "trial")).rejects.toThrow(NotFoundError);
    await expect(getDesk(dana, "driver-files", other)).rejects.toThrow(NotFoundError);
  });
});
