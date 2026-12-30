import { beforeAll, describe, expect, it } from "vitest";
import type { Db } from "@/core/db/client";
import { eq } from "drizzle-orm";
import * as schema from "@/core/db/schema";
import { NotFoundError, type Actor } from "@/core/services/context";
import { createOrganization } from "@/core/services/organizations";
import { STARTER } from "@/programs/part-135/questions";
import { DEFAULT_ITEMS, keptDue, standing, type ItemDef, type Pilot, type State, type WithId } from "@/programs/part-135/rules";
import {
  addPilot,
  addQuestion,
  archiveQuestion,
  assignTest,
  certifyTest,
  createLink,
  decideCredit,
  enroll,
  getDesk,
  linkToken,
  openLink,
  openTrial,
  recordCheck,
  recordEntry,
  recordMedical,
  revokeLink,
  saveTrial,
  setPilotArchived,
  setProfile,
  submitByLink,
  submitCredit,
  submitCreditByLink,
  submitTest,
  withdrawTest,
} from "@/programs/part-135/service";
import { buildQuestions, coverageChoices, maneuversFor, medicalExpiry, scoreOf, SUBJECTS, subjectsFor, walkthrough, type Subject, type Test } from "@/programs/part-135/testing";
import { citeUrl } from "@/programs/regs";
import { freshDb, makeUser } from "./helpers/db";

const D = Object.fromEntries(DEFAULT_ITEMS.map((d) => [d.key, d])) as Record<string, ItemDef>;
const first = () => 0;
const pilot = (over: Partial<Pilot> = {}): WithId<Pilot> => ({ id: "p", name: "Ana Reyes", seat: "PIC", entries: {}, aircraft: "airplane", ifr: true, ...over });
const state = (over: Partial<State> = {}): State => ({ program: { orgId: "o", timeZone: "UTC" }, pilots: [], items: [], tests: [], checks: [], questions: [], credits: [], ...over });

describe("citation links", () => {
  it("points at the cited paragraph", () => {
    expect(citeUrl("§135.293(a)")).toBe("https://www.ecfr.gov/current/title-14/chapter-I/subchapter-G/part-135/subpart-G/section-135.293#p-135.293(a)");
    expect(citeUrl("§135.351")).toBe("https://www.ecfr.gov/current/title-14/chapter-I/subchapter-G/part-135/subpart-H/section-135.351");
    expect(citeUrl("§61.23")).toBe("https://www.ecfr.gov/current/title-14/chapter-I/subchapter-D/part-61/subpart-A/section-61.23");
    expect(citeUrl("AIM 7-1-27")).toBe("https://www.faa.gov/air_traffic/publications/atpubs/aim_html/chap7_section_1.html#7-1-27");
    expect(citeUrl("Operations manual")).toBeUndefined();
  });
  it("links every built-in item, subject and starter question", () => {
    for (const c of [...DEFAULT_ITEMS.map((d) => d.cite), ...Object.values(SUBJECTS).map((s) => s.cite), ...STARTER.map((q) => q.cite)]) expect(citeUrl(c!), c).toBeTruthy();
  });
});

describe("starter questions", () => {
  it("are well formed and leave the operator's own subjects empty", () => {
    expect(new Set(STARTER.map((q) => q.id)).size).toBe(STARTER.length);
    for (const q of STARTER) {
      expect(q.choices.length, q.id).toBe(4);
      expect(new Set(q.choices).size, q.id).toBe(4);
      expect(["2", "3", "8"], q.id).not.toContain(q.subject);
    }
  });
});

describe("building and scoring", () => {
  it("asks by subject, for the pilot's aircraft and authority", () => {
    const air = buildQuestions(state(), pilot(), first);
    expect(air.some((q) => q.subject === "9")).toBe(false);
    const heli = buildQuestions(state(), pilot({ aircraft: "rotorcraft", ifr: false }), first);
    expect(heli.filter((q) => q.subject === "9")).toHaveLength(4);
    const source = new Map(STARTER.map((q) => [q.id, q]));
    expect(air.every((q) => source.get(q.id)!.only !== "rotorcraft")).toBe(true);
    expect(heli.every((q) => source.get(q.id)!.only !== "airplane" && !source.get(q.id)!.ifr)).toBe(true);
    // Every kind of pilot gets a question on each subject the starter bank covers.
    for (const aircraft of ["airplane", "rotorcraft", "powered-lift"] as const)
      for (const ifr of [true, false]) {
        const got = new Set(buildQuestions(state(), pilot({ aircraft, ifr }), first).map((q) => q.subject));
        for (const k of ["1", "4", "5", "6", "7"] as Subject[]) expect(got.has(k)).toBe(true);
      }
    // Limits that differ between airplanes and helicopters are not put to a powered-lift pilot.
    expect(buildQuestions(state(), pilot({ aircraft: "powered-lift" }), first).every((q) => q.subject === "9" || !source.get(q.id)!.only)).toBe(true);
  });
  it("keeps the right answer through the shuffle and prefers questions not asked before", () => {
    const s = state();
    const p = pilot();
    const a = buildQuestions(s, p, (n) => Math.floor(Math.random() * n));
    for (const q of a) expect(q.choices[q.answer]).toBe(STARTER.find((x) => x.id === q.id)!.choices[0]);
    s.tests.push({ id: "t", pilot: "p", status: "failed", questions: a, passMark: 80, assignedOn: "2026-01-01" });
    const b = buildQuestions(s, p, (n) => Math.floor(Math.random() * n));
    const used = new Set(a.map((q) => q.id));
    const seven = STARTER.filter((q) => q.subject === "7").length;
    expect(b.filter((q) => q.subject === "7" && used.has(q.id))).toHaveLength(Math.max(0, 8 - seven));
  });
  it("rounds a score down", () => {
    const q = buildQuestions(state(), pilot(), first).slice(0, 3);
    expect(scoreOf(q, [q[0]!.answer, q[1]!.answer, (q[2]!.answer + 1) % 4])).toBe(66);
  });
  it("lets the written test stand alone only for subjects it can cover", () => {
    const questions = buildQuestions(state(), pilot(), first);
    const t: Test = { pilot: "p", status: "submitted", questions, passMark: 80, assignedOn: "2026-01-01" };
    expect(coverageChoices(t, "1")).toEqual(["oral", "both"]); // no operator question on the manual or operations specifications
    expect(coverageChoices(t, "2")).toEqual(["oral"]);
    expect(coverageChoices(t, "6")).toEqual(["written", "oral", "both"]);
    expect(coverageChoices(t, "8")).toEqual(["oral", "none"]);
    const own = { ...t, questions: [...questions, { ...questions[0]!, id: "own", subject: "1" as const, own: true }] };
    expect(coverageChoices(own, "1")).toEqual(["written", "oral", "both"]);
    expect(subjectsFor(pilot())).not.toContain("9");
    expect(subjectsFor(pilot({ aircraft: "rotorcraft" }))).toContain("9");
  });
});

describe("dates", () => {
  it("keeps the due month for a completion in the month before or after", () => {
    const was = { date: "2026-01-15" }; // due 2027-01-31
    expect(keptDue(D["293b"]!, was, "2026-12-03")).toBe("2028-01-31");
    expect(keptDue(D["293b"]!, was, "2027-02-20")).toBe("2028-01-31");
    expect(keptDue(D["293b"]!, was, "2027-01-20")).toBeUndefined(); // the due month itself: the plain count agrees
    expect(keptDue(D["293b"]!, was, "2026-11-30")).toBeUndefined(); // too early: the cycle moves
    expect(keptDue(D["293b"]!, was, "2027-03-01")).toBeUndefined(); // too late
    expect(keptDue(D["297"]!, { date: "2026-06-10", due: "2026-12-31" }, "2027-01-05")).toBe("2027-06-30");
    expect(keptDue(D.medical!, { date: "2027-01-31" }, "2027-02-01")).toBeUndefined();
  });
  it("works out a medical's expiry from 61.23(d)", () => {
    const m = { examOn: "2026-08-31", over40: true, atpRequired: false } as const;
    expect(medicalExpiry({ ...m, class: "second" })).toBe("2027-08-31");
    expect(medicalExpiry({ ...m, class: "first", atpRequired: true })).toBe("2027-02-28");
    expect(medicalExpiry({ ...m, class: "first", over40: false, atpRequired: true })).toBe("2027-08-31");
    expect(medicalExpiry({ ...m, class: "second", atpRequired: true })).toBeUndefined();
  });
});

describe("walkthrough", () => {
  it("starts with what the pilot flies, then the most urgent item", () => {
    const p = pilot({ aircraft: undefined, ifr: undefined, entries: { "293b": { date: "2025-01-05" }, medical: { date: "2027-01-03" }, "299": { date: "2026-12-01" } } });
    const steps = walkthrough(state(), p, "2026-12-14");
    expect(steps.map((x) => x.key)).toEqual(["profile", "293b", "medical", "293a", "297", "recurrent", "299"]);
    expect(steps.at(-1)!.state).toBe("done");
  });
  it("leaves out the instrument check for a VFR-only pilot", () => {
    expect(walkthrough(state(), pilot({ ifr: false }), "2026-12-14").map((x) => x.key)).not.toContain("297");
  });
});

describe("on a saved desk", () => {
  let db: Db;
  let dana: Actor;
  let bob: Actor;
  let org: string;
  let other: string;
  let ana: string;
  let kai: string;
  const NOW = new Date("2026-12-14T19:30:00Z");
  const desk = async () => (await getDesk(dana, org)).state!;
  const the = async (id: string) => (await desk()).pilots.find((p) => p.id === id)!;
  const test = async (id: string) => (await desk()).tests.find((t) => t.id === id)!;
  const right = (t: Test) => t.questions.map((q) => String(q.answer));
  const wrong = (t: Test) => t.questions.map((q) => String((q.answer + 1) % q.choices.length));
  const sign = { checkPilot: "Cam Pike", certificate: "1234567", date: "2026-12-14", attested: true };
  const oral = { "1": "both", "2": "oral", "3": "oral", "4": "written", "5": "written", "6": "written", "7": "written", "8": "none" };

  beforeAll(async () => {
    db = await freshDb();
    dana = await makeUser(db, "dana@ridgeback.example");
    bob = await makeUser(db, "bob@other.example");
    org = (await createOrganization(dana, { name: "Ridgeback Air Charter" })).id;
    other = (await createOrganization(bob, { name: "Other Air" })).id;
    await enroll(dana, org, { timeZone: "Pacific/Honolulu" });
    await enroll(bob, other, { timeZone: "UTC" });
    ana = await addPilot(dana, org, { name: "Ana Reyes", seat: "PIC" }, NOW);
    kai = await addPilot(dana, org, { name: "Kai Nakamura", seat: "PIC" }, NOW);
  });

  it("assigns one test at a time, once the pilot's aircraft is confirmed", async () => {
    await expect(assignTest(dana, org, ana, {}, NOW)).rejects.toThrow(/Confirm what this pilot flies/);
    await expect(setProfile(dana, org, ana, { aircraft: "balloon", ifr: "yes" }, NOW)).rejects.toThrow(/kind of aircraft/);
    await setProfile(dana, org, ana, { aircraft: "airplane", ifr: "yes" }, NOW);
    await setProfile(dana, org, kai, { aircraft: "rotorcraft", ifr: "no" }, NOW);
    await expect(assignTest(dana, org, ana, { passMark: 0 }, NOW)).rejects.toThrow(/Pass mark/);
    const id = await assignTest(dana, org, ana, {}, NOW);
    await expect(assignTest(dana, org, ana, {}, NOW)).rejects.toThrow(/already has a test/);
    await withdrawTest(dana, org, id, NOW);
    await expect(submitTest(dana, org, ana, id, [], NOW)).rejects.toThrow(/already submitted/);
  });

  it("does not count a failed test, or a passed one that no check pilot has certified", async () => {
    const failing = await assignTest(dana, org, ana, {}, NOW);
    await expect(submitTest(dana, org, ana, failing, ["0"], NOW)).rejects.toThrow(/Answer question 2/);
    await submitTest(dana, org, ana, failing, wrong(await test(failing)), NOW);
    expect(await test(failing)).toMatchObject({ status: "failed", score: 0 });
    await expect(certifyTest(dana, org, failing, { ...sign, coverage: oral, reviewed: true }, NOW)).rejects.toThrow(/Only a passed test/);

    const id = await assignTest(dana, org, ana, {}, NOW);
    const answers = right(await test(id));
    answers[0] = String((Number(answers[0]) + 1) % 4);
    await submitTest(dana, org, ana, id, answers, NOW);
    await expect(submitTest(dana, org, ana, id, answers, NOW)).rejects.toThrow(/already submitted/);
    expect((await test(id)).status).toBe("submitted");
    expect((await the(ana)).entries["293a"]).toBeUndefined();

    const certify = (over: object) => certifyTest(dana, org, id, { ...sign, coverage: oral, reviewed: true, ...over }, NOW);
    await expect(certify({ coverage: { ...oral, "2": undefined } })).rejects.toThrow(/Aircraft systems.*was covered/);
    await expect(certify({ coverage: { ...oral, "1": "written" } })).rejects.toThrow(/was covered/);
    await expect(certify({ reviewed: false })).rejects.toThrow(/missed questions/);
    await expect(certify({ attested: false })).rejects.toThrow(/must confirm/);
    await expect(certify({ checkPilot: "ana reyes" })).rejects.toThrow(/own test/);
    await expect(certify({ date: "2026-12-13" })).rejects.toThrow(/before the test was submitted/);
    await certify({});
    expect((await the(ana)).entries["293a"]).toEqual({ date: "2026-12-14" });
    expect(await test(id)).toMatchObject({ status: "certified", completedOn: "2026-12-14", certifiedBy: { name: "Cam Pike" } });
  });

  it("records flight checks, carries the substitution, and keeps the due month", async () => {
    await recordEntry(dana, org, ana, { item: "297", date: "2026-05-20" }, NOW); // due 2026-11-30, now in the grace month
    const marks = Object.fromEntries(maneuversFor("297", await the(ana)).map((m) => [m.key, m.required ? "S" : "N"]));
    const input = { ...sign, item: "297", aircraft: "Cessna 208B", marks, result: "pass", alsoCompetency: true };
    await expect(recordCheck(dana, org, ana, { ...input, marks: { ...marks, missed: "U" } }, NOW)).rejects.toThrow(/cannot be passed/);
    await expect(recordCheck(dana, org, ana, { ...input, marks: { ...marks, equipment: "N" } }, NOW)).rejects.toThrow(/must be satisfactory/);
    await expect(recordCheck(dana, org, ana, { ...input, marks: {} }, NOW)).rejects.toThrow(/Mark "/);
    await expect(recordCheck(dana, org, ana, { ...input, date: "2026-12-15" }, NOW)).rejects.toThrow(/future/);
    await recordCheck(dana, org, ana, input, NOW);
    const e = (await the(ana)).entries;
    expect(e["297"]).toEqual({ date: "2026-12-14", due: "2027-05-31" });
    expect(e["293b"]).toEqual({ date: "2026-12-14" });
    // An older check goes on file without moving the dates.
    await recordCheck(dana, org, ana, { ...input, date: "2026-10-01" }, NOW);
    expect((await the(ana)).entries["297"]).toEqual({ date: "2026-12-14", due: "2027-05-31" });
  });

  it("shows a check that was not passed until it is", async () => {
    const marks = Object.fromEntries(maneuversFor("293b", await the(kai)).map((m) => [m.key, "S"]));
    expect(Object.keys(marks)).toContain("iimc");
    await recordEntry(dana, org, kai, { item: "293b", date: "2026-01-10" }, NOW);
    const input = { ...sign, item: "293b", aircraft: "Bell 407", marks };
    await recordCheck(dana, org, kai, { ...input, marks: { ...marks, landing: "U" }, result: "fail" }, NOW);
    const status = async () => standing(D["293b"]!, (await the(kai)).entries["293b"], "2026-12-14").status;
    expect(await status()).toBe("failed");
    expect(walkthrough(await desk(), await the(kai), "2026-12-14")[0]!.key).toBe("293b");
    await recordEntry(dana, org, kai, { item: "293b", date: "2026-01-10" }, NOW); // saving the old date again does not clear it
    expect(await status()).toBe("failed");
    await recordCheck(dana, org, kai, { ...input, result: "pass" }, NOW);
    expect((await the(kai)).entries["293b"]).toEqual({ date: "2026-12-14", due: "2028-01-31" }); // was due January 2027
  });

  it("recomputes an override left over from the last cycle", async () => {
    await recordEntry(dana, org, kai, { item: "recurrent", date: "2025-06-10", due: "2026-05-31" }, NOW);
    await recordEntry(dana, org, kai, { item: "recurrent", date: "2026-06-05", due: "2026-05-31" }, NOW);
    expect((await the(kai)).entries.recurrent).toEqual({ date: "2026-06-05", due: "2027-05-31" });
    await recordEntry(dana, org, kai, { item: "recurrent", date: "2026-06-05", due: "2027-06-30" }, NOW);
    expect((await the(kai)).entries.recurrent!.due).toBe("2027-06-30");
  });

  it("records a medical from its examination", async () => {
    await expect(recordMedical(dana, org, ana, { class: "second", examOn: "2026-12-01", atpRequired: true }, NOW)).rejects.toThrow(/first-class/);
    await recordMedical(dana, org, ana, { class: "first", examOn: "2026-12-01", over40: true, atpRequired: true }, NOW);
    expect((await the(ana)).entries.medical).toEqual({ date: "2027-06-30" });
  });

  it("uses the operator's questions until they are removed", async () => {
    await expect(addQuestion(dana, org, { subject: "2", text: "Max gross?", correct: "8,807 lb", wrong: ["8,807 LB"] }, NOW)).rejects.toThrow(/different/);
    const q = await addQuestion(dana, org, { subject: "2", text: "Max gross?", correct: "8,807 lb", wrong: ["9,000 lb", "", ""] }, NOW);
    let id = await assignTest(dana, org, ana, {}, NOW);
    expect((await test(id)).questions.find((x) => x.id === q)).toMatchObject({ own: true, subject: "2" });
    await withdrawTest(dana, org, id, NOW);
    await archiveQuestion(dana, org, q, NOW);
    id = await assignTest(dana, org, ana, {}, NOW);
    expect((await test(id)).questions.some((x) => x.id === q)).toBe(false);
    await withdrawTest(dana, org, id, NOW);
  });

  it("gives a pilot their own page and nothing else through a private link", async () => {
    await createLink(dana, org, ana, NOW);
    const token = linkToken(org, await the(ana), "2026-12-14")!;
    const page = await openLink(token, NOW);
    expect(page.orgName).toBe("Ridgeback Air Charter");
    expect(page.state.pilots.map((p) => p.name)).toEqual(["Ana Reyes"]);
    expect(page.state.checks.every((c) => c.pilot === ana)).toBe(true);
    const kais = await assignTest(dana, org, kai, {}, NOW);
    await expect(submitByLink(token, kais, right(await test(kais)), NOW)).rejects.toThrow(/Test not found/);
    const id = await assignTest(dana, org, ana, {}, NOW);
    // The link carries the questions without the answer key or the explanations, before and after
    // the pilot submits, until a check pilot certifies the test.
    const key = (await test(id)).questions;
    const keyless = async () => (await openLink(token, NOW)).state.tests.find((t) => t.id === id)!.questions;
    expect((await keyless()).map((q) => q.text)).toEqual(key.map((q) => q.text));
    expect((await keyless()).every((q) => q.answer === -1 && q.why === "" && q.cite === undefined)).toBe(true);
    await submitByLink(token, id, right(await test(id)), NOW);
    expect(await test(id)).toMatchObject({ status: "submitted", score: 100 });
    expect((await keyless()).every((q) => q.answer === -1 && q.why === "")).toBe(true);
    expect((await test(id)).questions).toEqual(key);

    await expect(openLink(`${token}x`, NOW)).rejects.toThrow(NotFoundError);
    await expect(openLink(token, new Date("2027-04-01T00:00:00Z"))).rejects.toThrow(NotFoundError); // expired
    await createLink(dana, org, ana, NOW);
    await expect(openLink(token, NOW)).rejects.toThrow(NotFoundError); // replaced
    const next = linkToken(org, await the(ana), "2026-12-14")!;
    await setPilotArchived(dana, org, ana, true, NOW);
    await expect(openLink(next, NOW)).rejects.toThrow(NotFoundError);
    await setPilotArchived(dana, org, ana, false, NOW);
    await openLink(next, NOW);
    await revokeLink(dana, org, ana, NOW);
    await expect(openLink(next, NOW)).rejects.toThrow(NotFoundError);
  });

  it("stops a link when the member who made it leaves the operator", async () => {
    const luis = await makeUser(db, "luis@ridgeback.example");
    await db.insert(schema.memberships).values({ orgId: org, userId: luis.id, role: "member" });
    await createLink(luis, org, kai, NOW);
    const token = linkToken(org, await the(kai), "2026-12-14")!;
    await openLink(token, NOW);
    await db.delete(schema.memberships).where(eq(schema.memberships.userId, luis.id));
    await expect(openLink(token, NOW)).rejects.toThrow(NotFoundError);
  });

  it("credits outside training only when the employer agrees and the rules allow it", async () => {
    await createLink(dana, org, ana, NOW);
    const token = linkToken(org, await the(ana), "2026-12-14")!;
    const claim = { item: "recurrent", date: "2026-12-02", provider: "part142", givenBy: "Harbor Training Center" };
    await submitCreditByLink(token, claim, NOW);
    expect((await the(ana)).entries.recurrent).toBeUndefined(); // submitting records nothing
    const pending = async () => (await desk()).credits.find((x) => x.status === "submitted")!;
    const c = await pending();
    const yes = { decision: "credit", decidedBy: "Dana Ito", confirmed: true };
    await expect(decideCredit(dana, org, c.id, { ...yes, confirmed: false }, NOW)).rejects.toThrow(/Confirm the statement/);
    await expect(decideCredit(dana, org, c.id, { ...yes, decidedBy: "Ana Reyes" }, NOW)).rejects.toThrow(/own submission/);
    await decideCredit(dana, org, c.id, yes, NOW);
    expect((await the(ana)).entries.recurrent).toEqual({ date: "2026-12-02" });
    await expect(decideCredit(dana, org, c.id, yes, NOW)).rejects.toThrow(/already decided/);

    // Self-study cannot be credited, only declined.
    await submitCredit(dana, org, ana, { ...claim, item: "299", provider: "other", givenBy: "Myself" }, NOW);
    await expect(decideCredit(dana, org, (await pending()).id, yes, NOW)).rejects.toThrow(/cannot be credited/);
    await expect(decideCredit(dana, org, (await pending()).id, { decision: "decline", decidedBy: "Dana Ito" }, NOW)).rejects.toThrow(/Reason/);
    await decideCredit(dana, org, (await pending()).id, { decision: "decline", decidedBy: "Dana Ito", reason: "Not a check pilot" }, NOW);
    expect((await the(ana)).entries["299"]).toBeUndefined();

    await submitCreditByLink(token, { item: "medical", class: "first", date: "2026-12-10", over40: false }, NOW);
    await decideCredit(dana, org, (await pending()).id, yes, NOW);
    expect((await the(ana)).entries.medical).toEqual({ date: "2027-12-31" });
    await expect(submitCreditByLink(token, { ...claim, date: "2026-12-20" }, NOW)).rejects.toThrow(/future/);
    for (let i = 0; i < 10; i++) await submitCreditByLink(token, claim, NOW);
    await expect(submitCreditByLink(token, claim, NOW)).rejects.toThrow(/already submitted/);
  });

  it("denies another operator", async () => {
    const id = (await desk()).tests[0]!.id;
    await expect(assignTest(bob, org, ana, {}, NOW)).rejects.toThrow(NotFoundError);
    await expect(certifyTest(bob, org, id, sign, NOW)).rejects.toThrow(NotFoundError);
    await expect(recordCheck(bob, other, ana, {}, NOW)).rejects.toThrow(/Pilot not found/);
    await expect(createLink(bob, org, ana, NOW)).rejects.toThrow(NotFoundError);
    await expect(submitCredit(bob, other, ana, {}, NOW)).rejects.toThrow(/Pilot not found/);
  });

  it("carries a trial's tests, checks and submissions to the saved desk", async () => {
    const visitor = await openTrial({ company: "Trial Air", timeZone: "UTC" });
    const p = await addPilot(visitor, "trial", { name: "Trial Pilot", seat: "SIC" });
    await setProfile(visitor, "trial", p, { aircraft: "airplane", ifr: "yes" });
    const t = await assignTest(visitor, "trial", p);
    await submitCredit(visitor, "trial", p, { item: "recurrent", date: "2026-01-02", provider: "employer", givenBy: "Dana" });
    const target = (await createOrganization(dana, { name: "Trial Air" })).id;
    await saveTrial(dana, target, visitor);
    const saved = (await getDesk(dana, target)).state!;
    expect(saved.tests.map((x) => [x.id, x.pilot])).toEqual([[t, p]]);
    expect(saved.credits).toHaveLength(1);
  });
});
