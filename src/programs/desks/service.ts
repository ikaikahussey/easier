import { randomInt, randomUUID } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { sign, verify, type OrgVault } from "@/core/crypto";
import { isIsoDate } from "@/core/dates";
import { withTenant, type Tx } from "@/core/db/client";
import { deskLog, deskPrograms, deskRecords, memberships, organizations } from "@/core/db/schema";
import { sessionSecret } from "@/core/services/auth";
import { NotFoundError, principal, ValidationError, vaultFor, type Actor } from "@/core/services/context";
import { companyName, createTrial, discardTrial, isTrial, readTrial, updateTrial, type TrialHeader, type TrialVisitor } from "@/core/services/trials";
import { todayIn } from "@/programs/part-120/rules";
import { TIME_ZONES } from "@/programs/part-120/types";
import { findDesk } from "./index";
import { addDays, buildQuestions, completed, dueCsv, dutiesFor, openTest, orgOf, scoreOf, scheduleOf, takersOf, takerView, unitsArePeople, type Counts, type TakerView } from "./rules";
import {
  LIMITS,
  type Completion,
  type Course,
  type DeskDefinition,
  type Duty,
  type IsoDate,
  type OwnItem,
  type OwnQuestion,
  type Program,
  type Signer,
  type State,
  type Subject,
  type SubjectKind,
  type Test,
  type WithId,
} from "./types";

type RecordKind = "subject" | "item" | "test" | "question";
const LIST = { subject: "subjects", item: "items", test: "tests", question: "questions" } as const satisfies Record<RecordKind, keyof State>;
const KINDS = Object.keys(LIST) as RecordKind[];
const rowsOf = (s: State, kind: RecordKind) => s[LIST[kind]] as { id: string }[];
const context = (slug: string, kind: string, id: string) => `desk:${slug}:${kind}:${id}`;

/** A signed-in member of the organization, or a visitor trying the desk before creating an account. */
export type DeskUser = Actor | TrialVisitor;

interface TrialDesk extends TrialHeader {
  state: State;
  log: LogEntry[];
}
const TRIAL_LOG_LIMIT = 50;

const emptyState = (program: Program): State => ({ program, subjects: [], items: [], tests: [], questions: [] });

/** The definition for a slug. Whether the desk is switched on is checked where the request arrives. */
export function deskOf(slug: string): DeskDefinition {
  const def = findDesk(slug);
  if (!def) throw new NotFoundError("Desk not found");
  return def;
}

async function loadState(tx: Tx, vault: OrgVault, program: Program): Promise<State> {
  const rows = await tx
    .select()
    .from(deskRecords)
    .where(and(eq(deskRecords.orgId, program.orgId), eq(deskRecords.slug, program.slug)))
    .orderBy(deskRecords.createdAt, deskRecords.id);
  const state = emptyState(program);
  for (const r of rows) {
    const kind = KINDS.find((k) => k === r.kind);
    if (kind) rowsOf(state, kind).push({ ...vault.open<object>(r.dataEnc, context(program.slug, kind, r.id)), id: r.id });
  }
  return state;
}

interface Ctx {
  def: DeskDefinition;
  state: State;
  today: IsoDate;
  create: <T extends object>(kind: RecordKind, data: T) => Promise<string>;
  save: <T extends { id: string }>(kind: RecordKind, row: T) => Promise<void>;
  log: (type: string, payload?: unknown) => Promise<void>;
}

/** The same operations over a trial desk: everything lives in the visitor's one sealed blob. */
const trialCtx = (def: DeskDefinition, desk: TrialDesk, now: Date): Ctx => {
  const state = desk.state;
  return {
    def,
    state,
    today: todayIn(state.program.timeZone, now),
    async create(kind, data) {
      const id = randomUUID();
      rowsOf(state, kind).push({ ...data, id });
      return id;
    },
    async save(kind, record) {
      const rows = rowsOf(state, kind);
      const i = rows.findIndex((r) => r.id === record.id);
      if (i < 0) throw new NotFoundError();
      rows[i] = record;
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
async function run<T>(actor: DeskUser, slug: string, orgId: string, now: Date, fn: (c: Ctx) => Promise<T>): Promise<T> {
  const def = deskOf(slug);
  if (isTrial(actor)) return updateTrial<TrialDesk, T>(actor, slug, (desk) => fn(trialCtx(def, desk, now)));
  return withTenant(principal(actor), async (tx) => {
    const [row] = await tx
      .select()
      .from(deskPrograms)
      .where(and(eq(deskPrograms.orgId, orgId), eq(deskPrograms.slug, slug)));
    if (!row) throw new NotFoundError("Desk not found");
    // One change to a desk at a time, so two quick submissions cannot lose one another's changes.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`desk:${slug}:${orgId}`}, 0))`);
    const vault = await vaultFor(tx, orgId);
    const program: Program = { orgId, slug, timeZone: row.timeZone };
    const c: Ctx = {
      def,
      state: await loadState(tx, vault, program),
      today: todayIn(program.timeZone, now),
      async create(kind, data) {
        const id = randomUUID();
        await tx.insert(deskRecords).values({ id, orgId, slug, kind, dataEnc: vault.seal(data, context(slug, kind, id)) });
        return id;
      },
      async save(kind, record) {
        const { id, ...data } = record;
        const updated = await tx
          .update(deskRecords)
          .set({ dataEnc: vault.seal(data, context(slug, kind, id)), updatedAt: now })
          .where(and(eq(deskRecords.id, id), eq(deskRecords.orgId, orgId), eq(deskRecords.slug, slug), eq(deskRecords.kind, kind)))
          .returning({ id: deskRecords.id });
        if (!updated.length) throw new NotFoundError();
      },
      async log(type, payload) {
        const id = randomUUID();
        await tx.insert(deskLog).values({ id, orgId, slug, actorId: actor.id, type, payloadEnc: payload === undefined ? null : vault.seal(payload, context(slug, "log", id)) });
      },
    };
    return fn(c);
  });
}

// ── Input checks ─────────────────────────────────────────────────────────────

const fail = (...issues: string[]): never => {
  throw new ValidationError(issues);
};

/**
 * These desks track that a duty was done, not the underlying file. Identity numbers have no place
 * in them, so text that looks like a Social Security number is refused instead of stored.
 */
const SSN = /\b\d{3}[- ]\d{2}[- ]\d{4}\b/;
const clean = (v: string | undefined, label: string, max: number): string => {
  const s = (v ?? "").trim();
  if (s.length > max) fail(`${label} is too long`);
  if (SSN.test(s)) fail(`${label} looks like it holds a Social Security number. Leave identity numbers out of this desk`);
  return s;
};
const text = (v: string | undefined, label: string, max: number): string => clean(v, label, max) || fail(`${label} is required`);
const dateOf = (v: string | undefined, label: string): IsoDate => {
  const s = (v ?? "").trim();
  if (!s) fail(`${label} is required`);
  if (!isIsoDate(s)) fail(`${label} must be a date`);
  return s;
};
const timeZoneOf = (v: string | undefined) => TIME_ZONES.find((z) => z === v) ?? fail("Time zone is not valid");

const subjectIn = (c: Ctx, id: string): WithId<Subject> => c.state.subjects.find((x) => x.id === id) ?? fail("Not found");
const activeIn = (c: Ctx, id: string): WithId<Subject> => {
  const subject = subjectIn(c, id);
  if (subject.archivedOn) fail("This file is archived");
  return subject;
};
const dutyIn = (c: Ctx, subject: Subject, key: string | undefined): Duty => dutiesFor(c.def, c.state, subject).find((d) => d.key === key) ?? fail("Item not found");
const courseIn = (c: Ctx, key: string | undefined): Course => c.def.courses.find((x) => x.key === key) ?? fail("Course not found");
const takerIn = (c: Ctx, id: string): WithId<Subject> => takersOf(c.def, c.state).find((t) => t.id === id) ?? fail("This person cannot be given a test");
const fiscalYearEnd = (c: Ctx) => orgOf(c.state)?.fiscalYearEnd ?? 12;

const newSubject = (kind: SubjectKind, name: string, today: IsoDate, detail?: string): Subject => ({ kind, name, ...(detail && { detail }), addedOn: today, duties: {}, training: {} });

// ── Desk ─────────────────────────────────────────────────────────────────────

export interface Desk {
  orgName: string;
  /** The company entered on a trial desk. */
  company?: string;
  state?: State;
}

/** The desk state, or just the organization name when the desk has not been started. NotFound for non-members. */
export async function getDesk(actor: DeskUser, slug: string, orgId: string): Promise<Desk> {
  deskOf(slug);
  if (isTrial(actor)) {
    const desk = await readTrial<TrialDesk>(actor, slug);
    return { orgName: desk.company ?? "Trial desk", company: desk.company, state: desk.state };
  }
  return withTenant(principal(actor), async (tx) => {
    const [org] = await tx
      .select({ name: organizations.name })
      .from(organizations)
      .innerJoin(memberships, eq(memberships.orgId, organizations.id))
      .where(and(eq(organizations.id, orgId), eq(memberships.userId, actor.id)));
    if (!org) throw new NotFoundError("Organization not found");
    const [row] = await tx
      .select()
      .from(deskPrograms)
      .where(and(eq(deskPrograms.orgId, orgId), eq(deskPrograms.slug, slug)));
    if (!row) return { orgName: org.name };
    return { orgName: org.name, state: await loadState(tx, await vaultFor(tx, orgId), { orgId, slug, timeZone: row.timeZone }) };
  });
}

/** Open a desk with no account. */
export async function openTrial(slug: string, input: { company?: string; timeZone?: string }, now = new Date()): Promise<TrialVisitor> {
  deskOf(slug);
  const company = companyName(input.company);
  const program: Program = { orgId: "trial", slug, timeZone: timeZoneOf(input.timeZone) };
  const state = emptyState(program);
  state.subjects.push({ ...newSubject("org", company, todayIn(program.timeZone, now)), id: randomUUID() });
  return createTrial(slug, { company, state, log: [] } satisfies TrialDesk);
}

/** Rename the company a trial desk is for. The record for the organization itself takes the same name. */
export async function setTrialCompany(visitor: TrialVisitor, slug: string, company: string | undefined): Promise<void> {
  deskOf(slug);
  const name = companyName(company);
  await updateTrial<TrialDesk, void>(visitor, slug, async (desk) => {
    desk.company = name;
    const org = orgOf(desk.state);
    if (org) org.name = name;
  });
}

/** Start a desk for an organization with everything entered in a trial, then remove the trial. */
export async function saveTrial(actor: Actor, slug: string, orgId: string, visitor: TrialVisitor, now = new Date()): Promise<void> {
  const desk = await readTrial<TrialDesk>(visitor, slug);
  await enroll(actor, slug, orgId, { timeZone: desk.state.program.timeZone }, now, desk.state);
  await discardTrial(visitor);
}

/** Start a desk for an organization, optionally with the records of a trial desk. */
export async function enroll(actor: Actor, slug: string, orgId: string, input: { timeZone?: string }, now = new Date(), carried?: State): Promise<void> {
  deskOf(slug);
  const timeZone = timeZoneOf(input.timeZone);
  await withTenant(principal(actor), async (tx) => {
    const [org] = await tx
      .select({ name: organizations.name })
      .from(organizations)
      .innerJoin(memberships, eq(memberships.orgId, organizations.id))
      .where(and(eq(organizations.id, orgId), eq(memberships.userId, actor.id)));
    if (!org) throw new NotFoundError("Organization not found");
    const [existing] = await tx
      .select()
      .from(deskPrograms)
      .where(and(eq(deskPrograms.orgId, orgId), eq(deskPrograms.slug, slug)));
    if (existing) fail("This organization already has this desk");
    await tx.insert(deskPrograms).values({ orgId, slug, timeZone, createdBy: actor.id });
    await tx.insert(deskLog).values({ orgId, slug, actorId: actor.id, type: "enrolled" });
    // Every desk has one record for the organization itself, which holds the duties it owes as a whole.
    const state = carried ?? emptyState({ orgId, slug, timeZone });
    const rows = KINDS.flatMap((kind) => rowsOf(state, kind).map((row) => ({ kind, row })));
    if (!orgOf(state)) rows.unshift({ kind: "subject", row: { ...newSubject("org", org.name, todayIn(timeZone, now)), id: randomUUID() } });
    const vault = await vaultFor(tx, orgId);
    const start = now.getTime();
    await tx.insert(deskRecords).values(
      // Records load in creation order, so keep the order they were entered in.
      rows.map(({ kind, row: { id, ...data } }, i) => ({ id, orgId, slug, kind, dataEnc: vault.seal(data, context(slug, kind, id)), createdAt: new Date(start + i) })),
    );
    if (carried) await tx.insert(deskLog).values({ orgId, slug, actorId: actor.id, type: "trial_records_saved" });
  });
}

/** Add a unit (a site, a driver, a state) or a person who takes tests. */
export async function addSubject(actor: DeskUser, slug: string, orgId: string, input: { kind?: string; name?: string; detail?: string }, now = new Date()): Promise<string> {
  return run(actor, slug, orgId, now, async (c) => {
    const kind: SubjectKind = input.kind === "unit" && c.def.unit ? "unit" : input.kind === "person" && c.def.courses.length && !unitsArePeople(c.def) ? "person" : fail("This desk does not keep that kind of file");
    if (c.state.subjects.filter((x) => !x.archivedOn).length >= LIMITS.subjects) fail(`A desk holds at most ${LIMITS.subjects} files`);
    const subject = newSubject(kind, text(input.name, "Name", 80), c.today, clean(input.detail, "Detail", 80));
    const id = await c.create("subject", subject);
    await c.log("subject_added", { id, kind });
    return id;
  });
}

/** Archive or restore a unit or person. Archived files leave the board and the counts; nothing is deleted. */
export async function setArchived(actor: DeskUser, slug: string, orgId: string, subjectId: string, archived: boolean, now = new Date()): Promise<void> {
  await run(actor, slug, orgId, now, async (c) => {
    const { archivedOn: _was, link: _link, ...subject } = subjectIn(c, subjectId);
    if (subject.kind === "org") fail("The organization's own record cannot be archived");
    // Archiving also ends the person's link.
    await c.save("subject", archived ? { ...subject, archivedOn: c.today } : subject);
    await c.log(archived ? "subject_archived" : "subject_restored", { id: subjectId });
  });
}

export async function setFiscalYearEnd(actor: DeskUser, slug: string, orgId: string, input: { month?: number }, now = new Date()): Promise<void> {
  await run(actor, slug, orgId, now, async (c) => {
    const org = orgOf(c.state) ?? fail("Not found");
    const month = input.month;
    if (month === undefined || !Number.isInteger(month) || month < 1 || month > 12) return fail("Choose the month the fiscal year ends");
    await c.save("subject", { ...org, fiscalYearEnd: month });
    await c.log("fiscal_year_set", { month });
  });
}

export interface CompletionInput {
  duty?: string;
  date?: string;
  by?: string;
  title?: string;
  /** The box confirming the duty's statement. */
  attested?: boolean;
  note?: string;
  /** Which deadline it counts for: "" to decide from the date, "open" or "earlier". */
  counts?: string;
  /** The new due date, for a duty whose date someone else sets (a renewed license's new expiry). */
  next?: string;
}

/** Record that a duty was done, by whom, and their confirmation of the duty's statement where it has one. */
export async function recordCompletion(actor: DeskUser, slug: string, orgId: string, subjectId: string, input: CompletionInput, now = new Date()): Promise<void> {
  await run(actor, slug, orgId, now, async (c) => {
    const subject = activeIn(c, subjectId);
    const duty = dutyIn(c, subject, input.duty);
    const record = subject.duties[duty.key];
    if (record?.na) fail("This item is marked not applicable. Clear that first");
    const date = dateOf(input.date, "Date completed");
    if (date > c.today) fail("Date completed cannot be in the future");
    if ((record?.history.length ?? 0) >= LIMITS.history) fail("This item's record is full. Archive this file and open a new one to keep recording");
    const by = text(input.by, duty.attest ? "Signer's name" : "Completed by", 80);
    const title = duty.attest ? text(input.title, "Signer's title", 80) : clean(input.title, "Title", 80);
    if (duty.attest && !input.attested) fail("The signer must confirm the statement");
    const note = clean(input.note, "Note", 500);
    const counts: Counts = input.counts === "open" || input.counts === "earlier" ? input.counts : "auto";
    const schedule = scheduleOf(duty, record);
    const next = schedule.kind === "cycle" && (input.next ?? "").trim() ? dateOf(input.next, "New due date") : undefined;
    if (next && next <= date) fail("The new due date must be after the date completed");
    if (duty.renews && record?.due && !next) fail("Enter the new expiry date. A renewal recorded without one would take the expiry off the list");
    const completion: Completion = { date, by, ...(title && { title }), ...(duty.attest && { attested: true as const }), ...(note && { note }) };
    await c.save("subject", { ...subject, duties: { ...subject.duties, [duty.key]: completed(duty, record, subject.addedOn, completion, fiscalYearEnd(c), counts, next) } });
    await c.log("completion_recorded", { subject: subjectId, duty: duty.key, date });
  });
}

/** Enter the next due date, or clear it to go back to the schedule. */
export async function setDue(actor: DeskUser, slug: string, orgId: string, subjectId: string, input: { duty?: string; due?: string }, now = new Date()): Promise<void> {
  await run(actor, slug, orgId, now, async (c) => {
    const subject = activeIn(c, subjectId);
    const duty = dutyIn(c, subject, input.duty);
    const { due: _was, day: _day, ...record } = subject.duties[duty.key] ?? { history: [] };
    const due = (input.due ?? "").trim() ? dateOf(input.due, "Due date") : undefined;
    await c.save("subject", { ...subject, duties: { ...subject.duties, [duty.key]: due ? { ...record, due } : record } });
    await c.log("due_set", { subject: subjectId, duty: duty.key, due });
  });
}

/** Mark a duty not applicable with the reason, or clear that. */
export async function setNotApplicable(actor: DeskUser, slug: string, orgId: string, subjectId: string, input: { duty?: string; reason?: string; clear?: boolean }, now = new Date()): Promise<void> {
  await run(actor, slug, orgId, now, async (c) => {
    const subject = activeIn(c, subjectId);
    const duty = dutyIn(c, subject, input.duty);
    const { na: _was, ...record } = subject.duties[duty.key] ?? { history: [] };
    await c.save("subject", { ...subject, duties: { ...subject.duties, [duty.key]: input.clear ? record : { ...record, na: text(input.reason, "Reason", 300) } } });
    await c.log(input.clear ? "applies_again" : "not_applicable", { subject: subjectId, duty: duty.key });
  });
}

/** Choose which of a duty's schedules a unit is on, such as its filing frequency. */
export async function setChoice(actor: DeskUser, slug: string, orgId: string, subjectId: string, input: { duty?: string; choice?: string }, now = new Date()): Promise<void> {
  await run(actor, slug, orgId, now, async (c) => {
    const subject = activeIn(c, subjectId);
    const duty = dutyIn(c, subject, input.duty);
    const choice = input.choice !== undefined && duty.choices && Object.hasOwn(duty.choices, input.choice) ? input.choice : fail("Choose one of the schedules offered");
    await c.save("subject", { ...subject, duties: { ...subject.duties, [duty.key]: { ...(subject.duties[duty.key] ?? { history: [] }), choice } } });
    await c.log("schedule_chosen", { subject: subjectId, duty: duty.key, choice });
  });
}

// ── The organization's own deadlines ─────────────────────────────────────────

export async function addItem(actor: DeskUser, slug: string, orgId: string, input: { name?: string; months?: number; due?: string }, now = new Date()): Promise<string> {
  return run(actor, slug, orgId, now, async (c) => {
    const org = orgOf(c.state) ?? fail("Not found");
    const months = input.months;
    if (months === undefined || !Number.isInteger(months) || months < 0 || months > LIMITS.maxMonths) return fail(`Months must be a whole number from 0 to ${LIMITS.maxMonths}`);
    if (c.state.items.filter((i) => !i.archivedOn).length >= LIMITS.ownItems) fail(`A desk holds at most ${LIMITS.ownItems} deadlines of its own`);
    const due = dateOf(input.due, "Due date");
    const id = await c.create("item", { name: text(input.name, "Name", 80), months } satisfies OwnItem);
    await c.save("subject", { ...org, duties: { ...org.duties, [`own:${id}`]: { history: [], due } } });
    await c.log("item_added", { id });
    return id;
  });
}

/** Stop tracking a deadline of the organization's own. What was recorded stays on the organization's record. */
export async function archiveItem(actor: DeskUser, slug: string, orgId: string, itemId: string, now = new Date()): Promise<void> {
  await run(actor, slug, orgId, now, async (c) => {
    const item = c.state.items.find((i) => i.id === itemId && !i.archivedOn) ?? fail("Deadline not found");
    await c.save("item", { ...item, archivedOn: c.today });
    await c.log("item_archived", { id: itemId });
  });
}

// ── Training and written tests ───────────────────────────────────────────────

/** Two entries of one name: letter case, spacing, periods and commas do not make a different person. */
const sameName = (a: string, b: string) => {
  const plain = (v: string) => v.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  return plain(a) === plain(b);
};

function signerOf(input: { by?: string; title?: string; attested?: boolean }, subject: Subject, what: string): Signer {
  const signer: Signer = { name: text(input.by, `${what}'s name`, 80), title: text(input.title, `${what}'s title`, 80) };
  if (sameName(signer.name, subject.name)) fail("A person cannot certify their own training or test");
  if (!input.attested) fail("The signer must confirm the statement");
  return signer;
}

function trained(subject: WithId<Subject>, course: Course, completion: Completion): WithId<Subject> {
  const history = [...(subject.training[course.key] ?? []), completion].sort((a, b) => a.date.localeCompare(b.date));
  return { ...subject, training: { ...subject.training, [course.key]: history } };
}

/** Record training given without this desk's written test, signed by the person the course names. */
export async function recordTraining(actor: DeskUser, slug: string, orgId: string, subjectId: string, input: { course?: string; date?: string; by?: string; title?: string; attested?: boolean }, now = new Date()): Promise<void> {
  await run(actor, slug, orgId, now, async (c) => {
    const subject = takerIn(c, subjectId);
    const course = courseIn(c, input.course);
    const date = dateOf(input.date, "Date completed");
    if (date > c.today) fail("Date completed cannot be in the future");
    const signer = signerOf(input, subject, "Signer");
    await c.save("subject", trained(subject, course, { date, by: signer.name, title: signer.title, attested: true }));
    await c.log("training_recorded", { subject: subjectId, course: course.key, date });
  });
}

export async function addQuestion(actor: DeskUser, slug: string, orgId: string, input: { course?: string; text?: string; correct?: string; wrong?: string[]; why?: string }, now = new Date()): Promise<string> {
  return run(actor, slug, orgId, now, async (c) => {
    const course = courseIn(c, input.course);
    const wrong = (input.wrong ?? []).map((w) => w.trim()).filter(Boolean);
    if (!wrong.length) fail("Enter at least one wrong answer");
    if (wrong.length > 3) fail("Enter at most three wrong answers");
    const choices = [text(input.correct, "Correct answer", 300), ...wrong.map((w) => text(w, "Wrong answer", 300))];
    if (new Set(choices.map((x) => x.toLowerCase())).size !== choices.length) fail("Each answer must be different");
    if (c.state.questions.filter((x) => !x.archivedOn).length >= LIMITS.ownQuestions) fail(`A desk holds at most ${LIMITS.ownQuestions} questions of its own`);
    const id = await c.create("question", { course: course.key, text: text(input.text, "Question", 500), choices, why: clean(input.why, "Explanation", 500) } satisfies OwnQuestion);
    await c.log("question_added", { id, course: course.key });
    return id;
  });
}

/** Stop asking a question. Tests that already include it keep their copy. */
export async function archiveQuestion(actor: DeskUser, slug: string, orgId: string, id: string, now = new Date()): Promise<void> {
  await run(actor, slug, orgId, now, async (c) => {
    const question = c.state.questions.find((x) => x.id === id && !x.archivedOn) ?? fail("Question not found");
    await c.save("question", { ...question, archivedOn: c.today });
    await c.log("question_archived", { id });
  });
}

const testIn = (c: Ctx, id: string): WithId<Test> => c.state.tests.find((t) => t.id === id) ?? fail("Test not found");

/** Build a written test for a person. One can be open per course at a time. */
export async function assignTest(actor: DeskUser, slug: string, orgId: string, subjectId: string, input: { course?: string; passMark?: number }, now = new Date()): Promise<string> {
  return run(actor, slug, orgId, now, async (c) => {
    const subject = takerIn(c, subjectId);
    const course = courseIn(c, input.course);
    if (openTest(c.state, subject.id, course.key)) fail("This person already has a test in progress for this course");
    const passMark = input.passMark ?? course.passMark;
    if (!Number.isInteger(passMark) || passMark < 1 || passMark > 100) fail("Pass mark must be a whole number from 1 to 100");
    const questions = buildQuestions(course, c.state, subject.id, (max) => randomInt(max));
    const id = await c.create("test", { subject: subject.id, course: course.key, status: "assigned", questions, passMark, assignedOn: c.today } satisfies Test);
    await c.log("test_assigned", { id, subject: subject.id, course: course.key });
    return id;
  });
}

export async function withdrawTest(actor: DeskUser, slug: string, orgId: string, testId: string, now = new Date()): Promise<void> {
  await run(actor, slug, orgId, now, async (c) => {
    const test = testIn(c, testId);
    if (test.status !== "assigned" && test.status !== "submitted") fail("This test is already finished");
    await c.save("test", { ...test, status: "withdrawn" });
    await c.log("test_withdrawn", { id: testId });
  });
}

export interface Submission {
  /** The chosen index for each question, in order. */
  given: (string | undefined)[];
  /** The box stating that the person named took the test themself. */
  statement?: boolean;
}

/** Score a test. It is submitted once, every question must be answered, and the score is worked out here, never in the browser. */
async function submitIn(c: Ctx, subjectId: string, testId: string, input: Submission, via: "desk" | "link"): Promise<void> {
  takerIn(c, subjectId);
  const test = testIn(c, testId);
  if (test.subject !== subjectId) fail("Test not found");
  if (test.status !== "assigned") fail("This test was already submitted");
  if (!input.statement) fail("Confirm that you are the person named and answered the questions yourself");
  const answers = test.questions.map((q, i) => (/^\d$/.test(input.given[i] ?? "") && Number(input.given[i]) < q.choices.length ? Number(input.given[i]) : fail(`Answer question ${i + 1}`)));
  const score = scoreOf(test.questions, answers);
  await c.save("test", { ...test, status: score >= test.passMark ? "submitted" : "failed", submittedOn: c.today, answers, score, statement: true });
  await c.log("test_submitted", { id: testId, score, via });
}

/** Submit a test taken on the organization's own device. */
export async function submitTest(actor: DeskUser, slug: string, orgId: string, subjectId: string, testId: string, input: Submission, now = new Date()): Promise<void> {
  await run(actor, slug, orgId, now, (c) => submitIn(c, subjectId, testId, input, "desk"));
}

/** The person the course names certifies a passed test. This is what records the training as complete. */
export async function certifyTest(actor: DeskUser, slug: string, orgId: string, testId: string, input: { by?: string; title?: string; attested?: boolean; date?: string }, now = new Date()): Promise<void> {
  await run(actor, slug, orgId, now, async (c) => {
    const test = testIn(c, testId);
    if (test.status !== "submitted") fail("Only a passed test that is waiting can be certified");
    const subject = takerIn(c, test.subject);
    const course = courseIn(c, test.course);
    const signer = signerOf(input, subject, "Certifier");
    const date = dateOf(input.date, "Date completed");
    if (date > c.today) fail("Date completed cannot be in the future");
    if (date < test.submittedOn!) fail("Date completed cannot be before the test was submitted");
    await c.save("test", { ...test, status: "certified", certifiedBy: signer, completedOn: date });
    await c.save("subject", trained(subject, course, { date, by: signer.name, title: signer.title, attested: true, test: testId }));
    await c.log("test_certified", { id: testId, subject: subject.id, course: course.key, date });
  });
}

// ── A test-taker's private link ──────────────────────────────────────────────

/**
 * The link names the organization, the desk, the person, the link and the member who made it,
 * signed under a key used for nothing else. Opening it reads as that member through row-level
 * security, so it stops working if they leave the organization. It reaches one person's tests and
 * nothing else, stops after `LIMITS.linkDays` days, and is replaced or turned off at will.
 */
const linkSecret = () => `desk-taker-link:${sessionSecret()}`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface LinkClaims {
  org: string;
  slug: string;
  subject: string;
  link: string;
  by: string;
}

/** The signed part of a person's link, or undefined when there is no live one. */
export const linkToken = (program: Program, subject: WithId<Subject>, today: IsoDate): string | undefined =>
  subject.link && !subject.archivedOn && subject.link.expiresOn >= today ? sign([program.orgId, program.slug, subject.id, subject.link.id, subject.link.by].join("|"), linkSecret()) : undefined;

function claimsOf(token: string): LinkClaims {
  const parts = verify(token, linkSecret())?.split("|") ?? [];
  const [org, slug, subject, link, by] = parts;
  if (parts.length !== 5 || ![org, subject, link, by].every((x) => UUID.test(x!)) || !findDesk(slug!)) throw new NotFoundError();
  return { org: org!, slug: slug!, subject: subject!, link: link!, by: by! };
}

/** The desk a link belongs to, so the page can check that it is switched on before reading anything. */
export const linkDesk = (token: string): string => claimsOf(token).slug;

/** Make a new link for a person. Any earlier one stops working. */
export async function createLink(actor: Actor, slug: string, orgId: string, subjectId: string, now = new Date()): Promise<void> {
  await run(actor, slug, orgId, now, async (c) => {
    const subject = takerIn(c, subjectId);
    await c.save("subject", { ...subject, link: { id: randomUUID(), by: actor.id, expiresOn: addDays(c.today, LIMITS.linkDays) } });
    await c.log("link_created", { subject: subjectId });
  });
}

export async function revokeLink(actor: Actor, slug: string, orgId: string, subjectId: string, now = new Date()): Promise<void> {
  await run(actor, slug, orgId, now, async (c) => {
    const { link: _was, ...subject } = subjectIn(c, subjectId);
    await c.save("subject", subject);
    await c.log("link_revoked", { subject: subjectId });
  });
}

const byLink = <T>(token: string, now: Date, fn: (c: Ctx, subject: WithId<Subject>) => Promise<T>): Promise<T> => {
  const claims = claimsOf(token);
  // The role gives no staff access: the link can do no more than a client member could.
  return run({ id: claims.by, email: "", role: "client" }, claims.slug, claims.org, now, async (c) => {
    const subject = takersOf(c.def, c.state).find((x) => x.id === claims.subject);
    if (!subject?.link || subject.link.id !== claims.link || subject.link.by !== claims.by || subject.link.expiresOn < c.today) throw new NotFoundError();
    return fn(c, subject);
  });
};

/**
 * What a test-taker sees through their link: their own tests and nothing else (see `takerView`).
 * NotFound for a link that is wrong, replaced, turned off or expired.
 */
export async function openLink(token: string, now = new Date()): Promise<TakerView> {
  const { org, slug, by } = claimsOf(token);
  const { orgName } = await getDesk({ id: by, email: "", role: "client" }, slug, org);
  return byLink(token, now, async (c, subject) => takerView(c.def, c.state, subject, orgName, c.today));
}

export async function submitByLink(token: string, testId: string, input: Submission, now = new Date()): Promise<void> {
  await byLink(token, now, (c, subject) => submitIn(c, subject.id, testId, input, "link"));
}

/** The same view for a test taken on the organization's own device, built by the same function. */
export async function takerViewFor(actor: DeskUser, slug: string, orgId: string, subjectId: string, now = new Date()): Promise<TakerView> {
  const { orgName } = await getDesk(actor, slug, orgId);
  return run(actor, slug, orgId, now, async (c) => takerView(c.def, c.state, takerIn(c, subjectId), orgName, c.today));
}

// ── Export and log ───────────────────────────────────────────────────────────

/** The due list as CSV. Same access rules as the desk. */
export async function dueListCsv(actor: Actor, slug: string, orgId: string, now = new Date()): Promise<string> {
  return run(actor, slug, orgId, now, async (c) => dueCsv(c.def, c.state, c.today));
}

export interface LogEntry {
  type: string;
  at: string;
}

export async function recentLog(actor: DeskUser, slug: string, orgId: string, limit = 10): Promise<LogEntry[]> {
  if (isTrial(actor)) return (await readTrial<TrialDesk>(actor, slug)).log.slice(0, limit);
  return withTenant(principal(actor), async (tx) => {
    const rows = await tx
      .select({ type: deskLog.type, at: deskLog.createdAt })
      .from(deskLog)
      .where(and(eq(deskLog.orgId, orgId), eq(deskLog.slug, slug)))
      .orderBy(desc(deskLog.createdAt))
      .limit(limit);
    return rows.map((r) => ({ type: r.type, at: r.at.toISOString() }));
  });
}
