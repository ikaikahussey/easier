import { randomInt, randomUUID } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { sign, verify, type OrgVault } from "@/core/crypto";
import { isIsoDate } from "@/core/dates";
import { withTenant, type Tx } from "@/core/db/client";
import { companyName, createTrial, discardTrial, isTrial, readTrial, updateTrial, type TrialHeader, type TrialVisitor } from "@/core/services/trials";
import type { CompanyDetails } from "@/core/company";
import { carryCompany, lookUpCompany } from "@/core/services/company";
import type { OrgProfile } from "@/core/product";
import { memberships, organizations, p135Log, p135Programs, p135Records } from "@/core/db/schema";
import { sessionSecret } from "@/core/services/auth";
import { NotFoundError, principal, ValidationError, vaultFor, type Actor } from "@/core/services/context";
import { todayIn } from "@/programs/part-120/rules";
import { TIME_ZONES } from "@/programs/part-120/types";
import { AIRCRAFT, dueCsv, itemDefs, itemsFor, keptDue, LIMITS, SEATS, type Aircraft, type CustomItem, type Entry, type IsoDate, type Pilot, type Program, type Seat, type State, type WithId } from "./rules";
import {
  buildQuestions,
  coverageChoices,
  creditBasis,
  isFlightItem,
  maneuversFor,
  MARK,
  medicalExpiry,
  missed,
  openTest,
  PROVIDER,
  scoreOf,
  SUBJECTS,
  subjectsFor,
  TEST_LIMITS,
  type Check,
  type CheckPilot,
  type Coverage,
  type Credit,
  type Mark,
  type Provider,
  type Question,
  type Subject,
  type Test,
} from "./testing";

export const part135Enabled = (env: NodeJS.ProcessEnv = process.env) => env.P135_ENABLED === "1";

type RecordKind = "pilot" | "item" | "test" | "check" | "question" | "credit";
const context = (kind: string, id: string) => `p135:${kind}:${id}`;

/** A signed-in member of the operator, or a visitor trying the desk before creating an account. */
export type DeskUser = Actor | TrialVisitor;

const SLUG = "part-135";
interface TrialDesk extends TrialHeader {
  state: State;
  log: LogEntry[];
}
const TRIAL_LOG_LIMIT = 50;

const emptyState = (program: Program): State => ({ program, pilots: [], items: [], tests: [], checks: [], questions: [], credits: [] });
/** Where each kind of record is kept in the desk state. */
const LIST = { pilot: "pilots", item: "items", test: "tests", check: "checks", question: "questions", credit: "credits" } as const satisfies Record<RecordKind, keyof State>;
const KINDS = Object.keys(LIST) as RecordKind[];
const rowsOf = (s: State, kind: RecordKind) => s[LIST[kind]] as { id: string }[];
/** A trial's state. Trials opened before tests and checks existed do not have those lists. */
const trialState = (desk: TrialDesk): State => (desk.state = { ...emptyState(desk.state.program), ...desk.state });

async function loadState(tx: Tx, vault: OrgVault, program: Program): Promise<State> {
  const rows = await tx.select().from(p135Records).where(eq(p135Records.orgId, program.orgId)).orderBy(p135Records.createdAt, p135Records.id);
  const state = emptyState(program);
  for (const r of rows) {
    const kind = KINDS.find((k) => k === r.kind);
    if (kind) rowsOf(state, kind).push({ ...vault.open<object>(r.dataEnc, context(kind, r.id)), id: r.id });
  }
  return state;
}

interface Ctx {
  state: State;
  today: IsoDate;
  create: <T extends object>(kind: RecordKind, data: T) => Promise<string>;
  save: <T extends { id: string }>(kind: RecordKind, row: T) => Promise<void>;
  log: (type: string, payload?: unknown) => Promise<void>;
}

/** The same operations over a trial desk: everything lives in the visitor's one sealed blob. */
const trialCtx = (desk: TrialDesk, now: Date): Ctx => {
  const state = trialState(desk);
  const rows = (kind: RecordKind) => rowsOf(state, kind);
  return {
    state,
    today: todayIn(state.program.timeZone, now),
    async create(kind, data) {
      const id = randomUUID();
      rows(kind).push({ ...data, id });
      return id;
    },
    async save(kind, record) {
      const i = rows(kind).findIndex((r) => r.id === record.id);
      if (i < 0) throw new NotFoundError();
      rows(kind)[i] = record;
    },
    async log(type) {
      desk.log = [{ type, at: now.toISOString() }, ...desk.log].slice(0, TRIAL_LOG_LIMIT);
    },
  };
};

/**
 * Run inside the tenant transaction with the decrypted desk state. Row-level security scopes
 * every statement to the actor's organizations; a non-member finds no program and gets NotFound.
 */
async function run<T>(actor: DeskUser, orgId: string, now: Date, fn: (c: Ctx) => Promise<T>): Promise<T> {
  if (isTrial(actor)) return updateTrial<TrialDesk, T>(actor, SLUG, (desk) => fn(trialCtx(desk, now)));
  return withTenant(principal(actor), async (tx) => {
    const [row] = await tx.select().from(p135Programs).where(eq(p135Programs.orgId, orgId));
    if (!row) throw new NotFoundError("Part 135 desk not found");
    // One change to a desk at a time, so two quick submissions cannot lose one another's changes.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`p135:${orgId}`}, 0))`);
    const vault = await vaultFor(tx, orgId);
    const program: Program = { orgId: row.orgId, timeZone: row.timeZone };
    const c: Ctx = {
      state: await loadState(tx, vault, program),
      today: todayIn(program.timeZone, now),
      async create(kind, data) {
        const id = randomUUID();
        await tx.insert(p135Records).values({ id, orgId, kind, dataEnc: vault.seal(data, context(kind, id)) });
        return id;
      },
      async save(kind, record) {
        const { id, ...data } = record;
        const updated = await tx
          .update(p135Records)
          .set({ dataEnc: vault.seal(data, context(kind, id)), updatedAt: now })
          .where(and(eq(p135Records.id, id), eq(p135Records.orgId, orgId), eq(p135Records.kind, kind)))
          .returning({ id: p135Records.id });
        if (!updated.length) throw new NotFoundError();
      },
      async log(type, payload) {
        const id = randomUUID();
        await tx.insert(p135Log).values({ id, orgId, actorId: actor.id, type, payloadEnc: payload === undefined ? null : vault.seal(payload, context("log", id)) });
      },
    };
    return fn(c);
  });
}

// ── Input checks ─────────────────────────────────────────────────────────────

const fail = (...issues: string[]): never => {
  throw new ValidationError(issues);
};
const text = (v: string | undefined, label: string, max: number) => {
  const s = (v ?? "").trim();
  if (!s) fail(`${label} is required`);
  if (s.length > max) fail(`${label} is too long`);
  return s;
};
const optionalDate = (v: string | undefined, label: string): IsoDate | undefined => {
  const s = (v ?? "").trim();
  if (!s) return undefined;
  if (!isIsoDate(s)) fail(`${label} must be a date`);
  return s;
};
const seatOf = (v: string | undefined): Seat => (v !== undefined && v in SEATS ? (v as Seat) : fail("Position is not valid"));
const pilotIn = (c: Ctx, id: string): WithId<Pilot> => c.state.pilots.find((p) => p.id === id) ?? fail("Pilot not found");

// ── Desk ─────────────────────────────────────────────────────────────────────

export interface Desk {
  orgName: string;
  /** The company entered on a trial desk. */
  company?: string;
  companyDetails?: CompanyDetails;
  state?: State;
}

/** The desk state, or just the organization name when tracking has not started. NotFound for non-members. */
export async function getDesk(actor: DeskUser, orgId: string): Promise<Desk> {
  if (isTrial(actor)) {
    const desk = await readTrial<TrialDesk>(actor, SLUG);
    const { company, companyDetails } = desk;
    const state = trialState(desk);
    return { orgName: company ?? "Trial desk", company, companyDetails, state };
  }
  return withTenant(principal(actor), async (tx) => {
    const [org] = await tx
      .select({ name: organizations.name, profile: organizations.profile })
      .from(organizations)
      .innerJoin(memberships, eq(memberships.orgId, organizations.id))
      .where(and(eq(organizations.id, orgId), eq(memberships.userId, actor.id)));
    if (!org) throw new NotFoundError("Organization not found");
    const [row] = await tx.select().from(p135Programs).where(eq(p135Programs.orgId, orgId));
    if (!row) return { orgName: org.name };
    return { orgName: org.name, companyDetails: (org.profile as OrgProfile).aviation, state: await loadState(tx, await vaultFor(tx, orgId), { orgId: row.orgId, timeZone: row.timeZone }) };
  });
}

const timeZoneOf = (v: string | undefined) => TIME_ZONES.find((z) => z === v) ?? fail("Time zone is not valid");

/** Open a desk with no account. */
export async function openTrial(input: { company?: string; timeZone?: string }): Promise<TrialVisitor> {
  const company = companyName(input.company);
  const program: Program = { orgId: "trial", timeZone: timeZoneOf(input.timeZone) };
  return createTrial(SLUG, { company, companyDetails: await lookUpCompany(company), state: emptyState(program), log: [] } satisfies TrialDesk);
}

/** Start a desk for an organization with everything entered in a trial, then remove the trial. */
export async function saveTrial(actor: Actor, orgId: string, visitor: TrialVisitor): Promise<void> {
  const desk = await readTrial<TrialDesk>(visitor, SLUG);
  const state = trialState(desk);
  await enroll(actor, orgId, { timeZone: state.program.timeZone }, state);
  await carryCompany(actor, orgId, { company: desk.company, companyDetails: desk.companyDetails });
  await discardTrial(visitor);
}

/** Start tracking for an organization, optionally with the records of a trial desk. */
export async function enroll(actor: Actor, orgId: string, input: { timeZone?: string }, carried?: State): Promise<void> {
  const timeZone = timeZoneOf(input.timeZone);
  await withTenant(principal(actor), async (tx) => {
    const [member] = await tx.select().from(memberships).where(and(eq(memberships.orgId, orgId), eq(memberships.userId, actor.id)));
    if (!member) throw new NotFoundError("Organization not found");
    const [existing] = await tx.select().from(p135Programs).where(eq(p135Programs.orgId, orgId));
    if (existing) fail("This organization already has a Part 135 desk");
    await tx.insert(p135Programs).values({ orgId, timeZone, createdBy: actor.id });
    await tx.insert(p135Log).values({ orgId, actorId: actor.id, type: "enrolled" });
    const rows = carried ? KINDS.flatMap((kind) => rowsOf(carried, kind).map((row) => ({ kind, row }))) : [];
    if (!rows.length) return;
    const vault = await vaultFor(tx, orgId);
    const start = Date.now();
    await tx.insert(p135Records).values(
      // Records load in creation order, so keep the order they were entered in.
      rows.map(({ kind, row: { id, ...data } }, i) => ({ id, orgId, kind, dataEnc: vault.seal(data, context(kind, id)), createdAt: new Date(start + i) })),
    );
    await tx.insert(p135Log).values({ orgId, actorId: actor.id, type: "trial_records_saved" });
  });
}

export async function addPilot(actor: DeskUser, orgId: string, input: { name?: string; seat?: string }, now = new Date()): Promise<string> {
  return run(actor, orgId, now, async (c) => {
    const pilot: Pilot = { name: text(input.name, "Pilot name", 80), seat: seatOf(input.seat), entries: {} };
    if (c.state.pilots.filter((p) => !p.archivedOn).length >= LIMITS.pilots) fail(`A desk holds at most ${LIMITS.pilots} pilots`);
    const id = await c.create("pilot", pilot);
    await c.log("pilot_added", { id, name: pilot.name });
    return id;
  });
}

export async function setSeat(actor: DeskUser, orgId: string, pilotId: string, input: { seat?: string }, now = new Date()): Promise<void> {
  await run(actor, orgId, now, async (c) => {
    const pilot = pilotIn(c, pilotId);
    const seat = seatOf(input.seat);
    if (seat === pilot.seat) return;
    await c.save("pilot", { ...pilot, seat });
    await c.log("seat_changed", { id: pilotId, seat });
  });
}

/** Archive or restore a pilot. Archived pilots leave the board and the counts; nothing is deleted. */
export async function setPilotArchived(actor: DeskUser, orgId: string, pilotId: string, archived: boolean, now = new Date()): Promise<void> {
  await run(actor, orgId, now, async (c) => {
    const { archivedOn: _was, ...pilot } = pilotIn(c, pilotId);
    await c.save("pilot", archived ? { ...pilot, archivedOn: c.today } : pilot);
    await c.log(archived ? "pilot_archived" : "pilot_restored", { id: pilotId });
  });
}

/**
 * Record one item for one pilot. An entry with no date, no override and not marked
 * not-applicable clears the item.
 */
export async function recordEntry(
  actor: DeskUser,
  orgId: string,
  pilotId: string,
  input: { item?: string; date?: string; due?: string; na?: boolean },
  now = new Date(),
): Promise<void> {
  await run(actor, orgId, now, async (c) => {
    const pilot = pilotIn(c, pilotId);
    const def = itemDefs(c.state).find((d) => d.key === input.item) ?? fail("Tracked item not found");
    const date = optionalDate(input.date, def.months > 0 ? "Date completed" : "Expiry date");
    const due = def.months > 0 ? optionalDate(input.due, "Due-date override") : undefined;
    if (def.months > 0 && date && date > c.today) fail("Date completed cannot be in the future");
    if (date && due && due < date && due !== pilot.entries[def.key]?.due) fail("Due-date override cannot be before the date completed");
    const entries = { ...pilot.entries };
    const was = entries[def.key];
    // The form sends back the override it was showing. With a new date, that override belongs to the
    // last cycle unless the user changed it, so the due month is worked out again.
    const stale = !!date && !!was?.date && date !== was.date && due === was.due;
    const keep = !due || stale ? (date && date !== was?.date ? keptDue(def, was, date) : due) : due;
    const entry: Entry = { ...(date && { date }), ...(keep && { due: keep }), ...(input.na && { na: true }) };
    if (date || due || input.na) entries[def.key] = was?.failedOn && !input.na && (!date || date === was.date) ? { ...entry, failedOn: was.failedOn } : entry;
    else delete entries[def.key];
    await c.save("pilot", { ...pilot, entries });
    await c.log("entry_recorded", { pilot: pilotId, item: def.key, ...entry });
  });
}

export async function addItem(actor: DeskUser, orgId: string, input: { name?: string; months?: number }, now = new Date()): Promise<string> {
  return run(actor, orgId, now, async (c) => {
    const name = text(input.name, "Item name", 60);
    const months = input.months;
    if (months === undefined || !Number.isInteger(months) || months < 0 || months > LIMITS.maxMonths) fail(`Months must be a whole number from 0 to ${LIMITS.maxMonths}`);
    if (c.state.items.filter((i) => !i.archivedOn).length >= LIMITS.customItems) fail(`A desk holds at most ${LIMITS.customItems} items of its own`);
    const id = await c.create("item", { name, months: months! } satisfies CustomItem);
    await c.log("item_added", { id, name, months });
    return id;
  });
}

/** Stop tracking an operator-defined item. Entries already recorded stay in each pilot's record. */
export async function archiveItem(actor: DeskUser, orgId: string, itemId: string, now = new Date()): Promise<void> {
  await run(actor, orgId, now, async (c) => {
    const item = c.state.items.find((i) => i.id === itemId && !i.archivedOn) ?? fail("Tracked item not found");
    await c.save("item", { ...item, archivedOn: c.today });
    await c.log("item_archived", { id: itemId });
  });
}

/** Confirm what a pilot flies. It decides which test subjects and checks apply. */
export async function setProfile(actor: DeskUser, orgId: string, pilotId: string, input: { aircraft?: string; ifr?: string }, now = new Date()): Promise<void> {
  await run(actor, orgId, now, async (c) => {
    const pilot = pilotIn(c, pilotId);
    const aircraft = input.aircraft && input.aircraft in AIRCRAFT ? (input.aircraft as Aircraft) : fail("Choose the kind of aircraft");
    if (input.ifr !== "yes" && input.ifr !== "no") fail("Say whether the pilot is authorized for IFR");
    await c.save("pilot", { ...pilot, aircraft, ifr: input.ifr === "yes" });
    await c.log("profile_confirmed", { id: pilotId, aircraft, ifr: input.ifr });
  });
}

/** Work out a medical certificate's expiry from the examination, and record it. */
export async function recordMedical(
  actor: DeskUser,
  orgId: string,
  pilotId: string,
  input: { class?: string; examOn?: string; over40?: boolean; atpRequired?: boolean },
  now = new Date(),
): Promise<void> {
  await run(actor, orgId, now, async (c) => {
    const pilot = pilotIn(c, pilotId);
    if (input.class !== "first" && input.class !== "second") return fail("Part 135 pilots need a first- or second-class medical certificate");
    const examOn = optionalDate(input.examOn, "Examination date") ?? fail("Examination date is required");
    if (examOn > c.today) fail("Examination date cannot be in the future");
    const date =
      medicalExpiry({ class: input.class, examOn, over40: !!input.over40, atpRequired: pilot.seat === "PIC" && !!input.atpRequired }) ??
      fail("A pilot in command who needs an airline transport pilot certificate needs a first-class medical certificate");
    await c.save("pilot", { ...pilot, entries: { ...pilot.entries, medical: { date } } });
    await c.log("entry_recorded", { pilot: pilotId, item: "medical", date, class: input.class, examOn });
  });
}

// ── Knowledge test ───────────────────────────────────────────────────────────

const isSubject = (v: string | undefined): v is Subject => v !== undefined && Object.hasOwn(SUBJECTS, v);

export async function addQuestion(
  actor: DeskUser,
  orgId: string,
  input: { subject?: string; text?: string; correct?: string; wrong?: string[]; why?: string },
  now = new Date(),
): Promise<string> {
  return run(actor, orgId, now, async (c) => {
    const subject = isSubject(input.subject) ? input.subject : fail("Choose a subject");
    const wrong = (input.wrong ?? []).map((w) => w.trim()).filter(Boolean);
    if (!wrong.length) fail("Enter at least one wrong answer");
    if (wrong.length > 3) fail("Enter at most three wrong answers");
    const choices = [text(input.correct, "Correct answer", 300), ...wrong.map((w) => text(w, "Wrong answer", 300))];
    if (new Set(choices.map((x) => x.toLowerCase())).size !== choices.length) fail("Each answer must be different");
    const why = (input.why ?? "").trim();
    if (why.length > 500) fail("Explanation is too long");
    if (c.state.questions.filter((q) => !q.archivedOn).length >= TEST_LIMITS.questions) fail(`A desk holds at most ${TEST_LIMITS.questions} questions of its own`);
    const id = await c.create("question", { subject, text: text(input.text, "Question", 500), choices, why } satisfies Question);
    await c.log("question_added", { id, subject });
    return id;
  });
}

/** Stop asking a question. Tests that already include it keep their copy. */
export async function archiveQuestion(actor: DeskUser, orgId: string, id: string, now = new Date()): Promise<void> {
  await run(actor, orgId, now, async (c) => {
    const question = c.state.questions.find((q) => q.id === id && !q.archivedOn) ?? fail("Question not found");
    await c.save("question", { ...question, archivedOn: c.today });
    await c.log("question_archived", { id });
  });
}

const testIn = (c: Ctx, id: string): WithId<Test> => c.state.tests.find((t) => t.id === id) ?? fail("Test not found");
const activePilotIn = (c: Ctx, id: string): WithId<Pilot> => {
  const pilot = pilotIn(c, id);
  if (pilot.archivedOn) fail("This pilot is archived");
  return pilot;
};

/** Build a written test for a pilot. One can be open at a time. */
export async function assignTest(actor: DeskUser, orgId: string, pilotId: string, input: { passMark?: number } = {}, now = new Date()): Promise<string> {
  return run(actor, orgId, now, async (c) => {
    const pilot = activePilotIn(c, pilotId);
    if (pilot.aircraft === undefined || pilot.ifr === undefined) fail("Confirm what this pilot flies first");
    if (openTest(c.state, pilotId)) fail("This pilot already has a test in progress");
    const passMark = input.passMark ?? TEST_LIMITS.defaultPassMark;
    if (!Number.isInteger(passMark) || passMark < 1 || passMark > 100) fail("Pass mark must be a whole number from 1 to 100");
    const questions = buildQuestions(c.state, pilot, (max) => randomInt(max));
    const id = await c.create("test", { pilot: pilotId, status: "assigned", questions, passMark, assignedOn: c.today } satisfies Test);
    await c.log("test_assigned", { id, pilot: pilotId });
    return id;
  });
}

export async function withdrawTest(actor: DeskUser, orgId: string, testId: string, now = new Date()): Promise<void> {
  await run(actor, orgId, now, async (c) => {
    const test = testIn(c, testId);
    if (test.status !== "assigned" && test.status !== "submitted") fail("This test is already finished");
    await c.save("test", { ...test, status: "withdrawn" });
    await c.log("test_withdrawn", { id: testId });
  });
}

async function submitIn(c: Ctx, pilotId: string, testId: string, given: (string | undefined)[]): Promise<void> {
  activePilotIn(c, pilotId);
  const test = testIn(c, testId);
  if (test.pilot !== pilotId) fail("Test not found");
  if (test.status !== "assigned") fail("This test was already submitted");
  const answers = test.questions.map((q, i) => (/^\d$/.test(given[i] ?? "") && Number(given[i]) < q.choices.length ? Number(given[i]) : fail(`Answer question ${i + 1}`)));
  const score = scoreOf(test.questions, answers);
  await c.save("test", { ...test, status: score >= test.passMark ? "submitted" : "failed", submittedOn: c.today, answers, score });
  await c.log("test_submitted", { id: testId, score });
}

/** Score a test. `given` holds the chosen index for each question. A test is submitted once. */
export async function submitTest(actor: DeskUser, orgId: string, pilotId: string, testId: string, given: (string | undefined)[], now = new Date()): Promise<void> {
  await run(actor, orgId, now, (c) => submitIn(c, pilotId, testId, given));
}

export interface SignOff {
  checkPilot?: string;
  certificate?: string;
  date?: string;
  /** The box stating that the named person is an authorized check pilot and gave the test or check. */
  attested?: boolean;
}

function signOff(c: Ctx, pilot: Pilot, input: SignOff): { by: CheckPilot; date: IsoDate } {
  const by: CheckPilot = { name: text(input.checkPilot, "Check pilot's name", 80), certificate: text(input.certificate, "Check pilot's certificate number", 40) };
  if (by.name.toLowerCase() === pilot.name.toLowerCase()) fail("A pilot cannot give their own test or check");
  const date = optionalDate(input.date, "Date completed") ?? fail("Date completed is required");
  if (date > c.today) fail("Date completed cannot be in the future");
  if (!input.attested) fail("The check pilot must confirm the statement");
  return { by, date };
}

/** The pilot's entries after completing an item, unless a later completion is already recorded. */
function complete(c: Ctx, pilot: Pilot, item: string, date: IsoDate): Record<string, Entry> {
  const def = itemDefs(c.state).find((d) => d.key === item)!;
  const was = pilot.entries[item];
  if ((was?.date && was.date > date) || (was?.failedOn && was.failedOn > date)) return pilot.entries;
  const due = keptDue(def, was, date) ?? (was?.date === date && !was.failedOn ? was.due : undefined);
  return { ...pilot.entries, [item]: { date, ...(due && { due }) } };
}

/** A check pilot certifies a passed test. This is what records the knowledge test as complete. */
export async function certifyTest(actor: DeskUser, orgId: string, testId: string, input: SignOff & { coverage?: Record<string, string | undefined>; reviewed?: boolean }, now = new Date()): Promise<void> {
  await run(actor, orgId, now, async (c) => {
    const test = testIn(c, testId);
    if (test.status !== "submitted") fail("Only a passed test that is waiting for a check pilot can be certified");
    const pilot = activePilotIn(c, test.pilot);
    const coverage: Partial<Record<Subject, Coverage>> = {};
    for (const k of subjectsFor(pilot)) {
      const how = input.coverage?.[k];
      coverage[k] = coverageChoices(test, k).find((x) => x === how) ?? fail(`Say how "${SUBJECTS[k].name}" was covered`);
    }
    if (missed(test).length && !input.reviewed) fail("Review the missed questions with the pilot first");
    const { by, date } = signOff(c, pilot, input);
    if (date < test.submittedOn!) fail("Date completed cannot be before the test was submitted");
    await c.save("test", { ...test, status: "certified", certifiedBy: by, completedOn: date, coverage });
    await c.save("pilot", { ...pilot, entries: complete(c, pilot, "293a", date) });
    await c.log("test_certified", { id: testId, pilot: pilot.id, date, by });
  });
}

// ── Flight checks ────────────────────────────────────────────────────────────

/** Record a flight check given by a check pilot, passed or not, and the next due date. */
export async function recordCheck(
  actor: DeskUser,
  orgId: string,
  pilotId: string,
  input: SignOff & { item?: string; aircraft?: string; details?: string; marks?: Record<string, string | undefined>; result?: string; alsoCompetency?: boolean; notes?: string },
  now = new Date(),
): Promise<string> {
  return run(actor, orgId, now, async (c) => {
    const pilot = activePilotIn(c, pilotId);
    const item = input.item !== undefined && isFlightItem(input.item) ? input.item : fail("Check not found");
    if (input.result !== "pass" && input.result !== "fail") fail("Choose the result");
    const passed = input.result === "pass";
    const marks: Record<string, Mark> = {};
    for (const m of maneuversFor(item, pilot)) {
      const mark = input.marks?.[m.key];
      marks[m.key] = mark !== undefined && Object.hasOwn(MARK, mark) ? (mark as Mark) : fail(`Mark "${m.name}"`);
      if (passed && marks[m.key] === "U") fail(`"${m.name}" is not satisfactory, so the check cannot be passed`);
      if (passed && m.required && marks[m.key] !== "S") fail(`"${m.name}" must be satisfactory to pass this check`);
    }
    const { by, date } = signOff(c, pilot, input);
    const details = (input.details ?? "").trim();
    const notes = (input.notes ?? "").trim();
    if (item === "299" && !details) fail("Enter the route and airports");
    if (details.length > 300) fail(item === "299" ? "Route and airports are too long" : "Simulator or device is too long");
    if (notes.length > 1000) fail("Notes are too long");
    const alsoCompetency = item === "297" && passed && !!input.alsoCompetency;
    const check: Check = {
      pilot: pilotId,
      item,
      date,
      aircraft: text(input.aircraft, "Aircraft type", 60),
      ...(details && { details }),
      marks,
      passed,
      ...(alsoCompetency && { alsoCompetency }),
      checkedBy: by,
      ...(notes && { notes }),
    };
    const id = await c.create("check", check);
    let entries = pilot.entries;
    if (passed) {
      entries = complete(c, pilot, item, date);
      if (alsoCompetency) entries = complete(c, { ...pilot, entries }, "293b", date);
    } else if (!entries[item]?.date || entries[item].date <= date) entries = { ...entries, [item]: { ...entries[item], na: undefined, failedOn: date } };
    await c.save("pilot", { ...pilot, entries });
    await c.log(passed ? "check_passed" : "check_not_passed", { id, pilot: pilotId, item, date, by });
    return id;
  });
}

// ── Training a pilot asks to have credited ───────────────────────────────────

export interface CreditInput {
  item?: string;
  date?: string;
  provider?: string;
  givenBy?: string;
  class?: string;
  over40?: boolean;
  notes?: string;
}
/** Undecided submissions one pilot can have, since a pilot's link needs no account. */
const PENDING_LIMIT = 10;

async function submitCreditIn(c: Ctx, pilotId: string, input: CreditInput): Promise<string> {
  const pilot = activePilotIn(c, pilotId);
  const def = itemsFor(pilot, itemDefs(c.state)).find((d) => d.key === input.item) ?? fail("Choose what was completed");
  if (c.state.credits.filter((x) => x.pilot === pilotId && x.status === "submitted").length >= PENDING_LIMIT) fail("Wait for your employer to decide on what you have already submitted");
  const medical = def.key === "medical";
  const date = optionalDate(input.date, "Date") ?? fail("Date is required");
  // An operator's own fixed-expiry item is submitted with its expiry date.
  if ((def.months > 0 || medical) && date > c.today) fail("Date cannot be in the future");
  const notes = (input.notes ?? "").trim();
  if (notes.length > 500) fail("Notes are too long");
  if (medical && input.class !== "first" && input.class !== "second") fail("Part 135 pilots need a first- or second-class medical certificate");
  const credit: Credit = {
    pilot: pilotId,
    item: def.key,
    name: def.name,
    date,
    ...(medical
      ? { medical: { class: input.class as "first" | "second", over40: !!input.over40 } }
      : {
          provider: input.provider !== undefined && Object.hasOwn(PROVIDER, input.provider) ? (input.provider as Provider) : fail("Choose who gave it"),
          givenBy: text(input.givenBy, "Name of the instructor, check pilot or training center", 120),
        }),
    ...(notes && { notes }),
    status: "submitted",
    submittedOn: c.today,
  };
  const id = await c.create("credit", credit);
  await c.log("credit_submitted", { id, pilot: pilotId, item: def.key });
  return id;
}

/** Ask the employer to credit something a pilot completed. Nothing is recorded as complete until the employer agrees. */
export async function submitCredit(actor: DeskUser, orgId: string, pilotId: string, input: CreditInput, now = new Date()): Promise<string> {
  return run(actor, orgId, now, (c) => submitCreditIn(c, pilotId, input));
}

/** The employer credits a submission, which records the item, or declines it. */
export async function decideCredit(
  actor: DeskUser,
  orgId: string,
  creditId: string,
  input: { decision?: string; decidedBy?: string; confirmed?: boolean; atpRequired?: boolean; reason?: string },
  now = new Date(),
): Promise<void> {
  await run(actor, orgId, now, async (c) => {
    const credit = c.state.credits.find((x) => x.id === creditId) ?? fail("Submission not found");
    if (credit.status !== "submitted") fail("This submission is already decided");
    const pilot = activePilotIn(c, credit.pilot);
    const decidedBy = text(input.decidedBy, "Your name", 80);
    if (decidedBy.toLowerCase() === pilot.name.toLowerCase()) fail("A pilot cannot decide on their own submission");
    const decided = { ...credit, decidedOn: c.today, decidedBy };
    if (input.decision === "decline") {
      await c.save("credit", { ...decided, status: "declined", reason: text(input.reason, "Reason", 500) });
      await c.log("credit_declined", { id: creditId, pilot: pilot.id });
      return;
    }
    if (input.decision !== "credit") fail("Choose a decision");
    const basis = creditBasis(credit);
    if ("blocked" in basis) return fail(basis.blocked);
    if (!input.confirmed) fail("Confirm the statement to credit this");
    const def = itemDefs(c.state).find((d) => d.key === credit.item) ?? fail("This item is no longer tracked");
    let entries = pilot.entries;
    if (credit.medical) {
      const date =
        medicalExpiry({ ...credit.medical, examOn: credit.date, atpRequired: pilot.seat === "PIC" && !!input.atpRequired }) ??
        fail("A pilot in command who needs an airline transport pilot certificate needs a first-class medical certificate");
      entries = { ...entries, medical: { date } };
    } else entries = complete(c, pilot, def.key, credit.date);
    await c.save("credit", { ...decided, status: "credited" });
    await c.save("pilot", { ...pilot, entries });
    await c.log("credit_accepted", { id: creditId, pilot: pilot.id, item: credit.item, date: credit.date, decidedBy });
  });
}

// ── A pilot's private link ───────────────────────────────────────────────────

/**
 * The link names the operator, the pilot, the link and the member who made it, signed under a key
 * used for nothing else. Opening it reads as that member through row-level security, so it stops
 * working if they leave the operator, and it can reach only the one pilot's page and tests.
 */
const linkSecret = () => `p135-pilot-link:${sessionSecret()}`;

interface LinkClaims {
  org: string;
  pilot: string;
  link: string;
  by: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The signed part of a pilot's link, or undefined when there is no live one. */
export const linkToken = (orgId: string, p: WithId<Pilot>, today: IsoDate): string | undefined =>
  p.link && !p.archivedOn && p.link.expiresOn >= today ? sign([orgId, p.id, p.link.id, p.link.by].join("|"), linkSecret()) : undefined;

function claimsOf(token: string): LinkClaims {
  const parts = verify(token, linkSecret())?.split("|") ?? [];
  if (parts.length !== 4 || !parts.every((x) => UUID.test(x))) throw new NotFoundError();
  return { org: parts[0]!, pilot: parts[1]!, link: parts[2]!, by: parts[3]! };
}

/** Make a new link for a pilot. Any earlier one stops working. */
export async function createLink(actor: Actor, orgId: string, pilotId: string, now = new Date()): Promise<void> {
  await run(actor, orgId, now, async (c) => {
    const pilot = activePilotIn(c, pilotId);
    const expiresOn = new Date(Date.parse(c.today) + TEST_LIMITS.linkDays * 86_400_000).toISOString().slice(0, 10);
    await c.save("pilot", { ...pilot, link: { id: randomUUID(), by: actor.id, expiresOn } });
    await c.log("link_created", { pilot: pilotId });
  });
}

export async function revokeLink(actor: Actor, orgId: string, pilotId: string, now = new Date()): Promise<void> {
  await run(actor, orgId, now, async (c) => {
    const { link: _was, ...pilot } = pilotIn(c, pilotId);
    await c.save("pilot", pilot);
    await c.log("link_revoked", { pilot: pilotId });
  });
}

const byLink = <T>(token: string, now: Date, fn: (c: Ctx, pilot: WithId<Pilot>) => Promise<T>): Promise<T> => {
  const claims = claimsOf(token);
  // The role gives no staff access: the link can do no more than a client member could.
  return run({ id: claims.by, email: "", role: "client" }, claims.org, now, async (c) => {
    const pilot = c.state.pilots.find((p) => p.id === claims.pilot);
    if (!pilot?.link || pilot.archivedOn || pilot.link.id !== claims.link || pilot.link.by !== claims.by || pilot.link.expiresOn < c.today) throw new NotFoundError();
    return fn(c, pilot);
  });
};

/**
 * A test as a pilot's link may carry it. Until a check pilot has certified a test, or it has
 * failed, the pilot's page shows no answers, so the answer key and the explanations are taken
 * out here and never reach the page at all.
 */
const withoutKey = (t: WithId<Test>): WithId<Test> =>
  t.status === "assigned" || t.status === "submitted" ? { ...t, questions: t.questions.map(({ cite: _cite, ...q }) => ({ ...q, answer: -1, why: "" })) } : t;

export interface PilotDesk {
  orgName: string;
  pilot: WithId<Pilot>;
  /** Only this pilot's records. No other pilot, and not the operator's question list. */
  state: State;
  today: IsoDate;
}

/** What a pilot sees through their link. NotFound for a link that is wrong, replaced or expired. */
export async function openLink(token: string, now = new Date()): Promise<PilotDesk> {
  const { org, by } = claimsOf(token);
  const { pilot, state, today } = await byLink(token, now, async (c, pilot) => ({
    pilot,
    today: c.today,
    state: { ...c.state, pilots: [pilot], questions: [], tests: c.state.tests.filter((t) => t.pilot === pilot.id).map(withoutKey), checks: c.state.checks.filter((k) => k.pilot === pilot.id), credits: c.state.credits.filter((x) => x.pilot === pilot.id) },
  }));
  const { orgName } = await getDesk({ id: by, email: "", role: "client" }, org);
  return { orgName, pilot, state, today };
}

export async function submitByLink(token: string, testId: string, given: (string | undefined)[], now = new Date()): Promise<void> {
  await byLink(token, now, (c, pilot) => submitIn(c, pilot.id, testId, given));
}

export async function submitCreditByLink(token: string, input: CreditInput, now = new Date()): Promise<void> {
  await byLink(token, now, (c, pilot) => submitCreditIn(c, pilot.id, input));
}

/** The due list as CSV. Same access rules as the desk. */
export async function dueListCsv(actor: Actor, orgId: string, now = new Date()): Promise<string> {
  return run(actor, orgId, now, async (c) => dueCsv(c.state, c.today));
}

export interface LogEntry {
  type: string;
  at: string;
}

export async function recentLog(actor: DeskUser, orgId: string, limit = 10): Promise<LogEntry[]> {
  if (isTrial(actor)) return (await readTrial<TrialDesk>(actor, SLUG)).log.slice(0, limit);
  return withTenant(principal(actor), async (tx) => {
    const rows = await tx.select({ type: p135Log.type, at: p135Log.createdAt }).from(p135Log).where(eq(p135Log.orgId, orgId)).orderBy(desc(p135Log.createdAt)).limit(limit);
    return rows.map((r) => ({ type: r.type, at: r.at.toISOString() }));
  });
}
