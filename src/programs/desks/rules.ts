/**
 * Due dates, standings, tests and the test-taker's view for every definition-driven desk.
 * Pure functions: nothing here reads a clock, a database or the environment.
 */
import {
  LIMITS,
  type Asked,
  type Completion,
  type Course,
  type DeskDefinition,
  type Duty,
  type DutyRecord,
  type IsoDate,
  type OwnItem,
  type Schedule,
  type State,
  type Subject,
  type Test,
  type TestStatus,
  type WithId,
} from "./types";

// ── Dates ────────────────────────────────────────────────────────────────────

const parse = (s: string | undefined): Date | undefined => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s ?? "");
  if (!m) return undefined;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCMonth() === Number(m[2]) - 1 ? d : undefined;
};
const must = (s: IsoDate): Date => {
  const d = parse(s);
  if (!d) throw new Error(`Not a date: ${s}`);
  return d;
};
const iso = (d: Date): IsoDate => d.toISOString().slice(0, 10);
const lastDay = (year: number, month0: number) => new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate();
/** A date from a year, a month counted from 0 (it may run past 11) and a day, clamped to the month's length. */
const ymd = (year: number, month0: number, day: number | "last"): IsoDate => {
  const y = year + Math.floor(month0 / 12);
  const m = ((month0 % 12) + 12) % 12;
  const last = lastDay(y, m);
  return iso(new Date(Date.UTC(y, m, day === "last" ? last : Math.min(day, last))));
};

export const addDays = (d: IsoDate, n: number): IsoDate => iso(new Date(must(d).getTime() + n * 86_400_000));

/** The same day of the month `n` months later, or that month's last day when it is shorter. */
export function addMonths(d: IsoDate, n: number): IsoDate {
  const at = must(d);
  return ymd(at.getUTCFullYear(), at.getUTCMonth() + n, at.getUTCDate());
}

const daysBetween = (a: IsoDate, b: IsoDate) => Math.round((must(b).getTime() - must(a).getTime()) / 86_400_000);

/**
 * `n` months after `d`, on day `day` of that month (its last day when it is shorter). A deadline on
 * the 31st stays on the 31st after passing through February, instead of sliding to the 28th for good.
 */
export function addMonthsOn(d: IsoDate, n: number, day: number): IsoDate {
  const at = must(d);
  return ymd(at.getUTCFullYear(), at.getUTCMonth() + n, day);
}
const dayOf = (d: IsoDate) => must(d).getUTCDate();
/** The day halfway between two dates. */
const midpoint = (a: IsoDate, b: IsoDate): IsoDate => addDays(a, Math.floor(daysBetween(a, b) / 2));

/** Whether a schedule falls on dates fixed by the calendar, as opposed to counting from the last completion. */
export const isFixed = (s: Schedule) => s.kind === "yearly" || s.kind === "dates" || s.kind === "monthly" || s.kind === "after-year-end";

/** Every date a fixed schedule falls on in the years around `year`, in order. */
function occurrences(s: Schedule, year: number, fiscalYearEnd: number): IsoDate[] {
  const years = [-3, -2, -1, 0, 1, 2, 3].map((n) => year + n);
  const out: IsoDate[] = [];
  for (const y of years) {
    if (s.kind === "yearly") {
      if (!s.parity || (s.parity === "odd") === (y % 2 !== 0)) out.push(ymd(y, s.month - 1, s.day));
    } else if (s.kind === "dates") {
      for (const [m, d] of s.dates) out.push(ymd(y, m - 1, d));
    } else if (s.kind === "monthly") {
      for (let m = 0; m < 12; m++) out.push(ymd(y, m, s.day));
    } else if (s.kind === "after-year-end") {
      const end = ymd(y, fiscalYearEnd - 1, "last");
      out.push(s.days !== undefined ? addDays(end, s.days) : ymd(y, fiscalYearEnd - 1 + (s.months ?? 0), s.day ?? "last"));
    }
  }
  return out.sort();
}

/** The first date of a fixed schedule after `after`, or on it when `inclusive`. */
export function nextOccurrence(s: Schedule, after: IsoDate, fiscalYearEnd = 12, inclusive = false): IsoDate | undefined {
  return occurrences(s, must(after).getUTCFullYear(), fiscalYearEnd).find((d) => (inclusive ? d >= after : d > after));
}

/** The last date of a fixed schedule before `before`. */
export function previousOccurrence(s: Schedule, before: IsoDate, fiscalYearEnd = 12): IsoDate | undefined {
  return occurrences(s, must(before).getUTCFullYear(), fiscalYearEnd).findLast((d) => d < before);
}

// ── Where a duty stands ──────────────────────────────────────────────────────

export type Status = "overdue" | "soon" | "upcoming" | "current" | "none" | "done" | "na";
export const STATUS_LABEL: Record<Status, string> = {
  overdue: "Overdue",
  soon: `Due in ${LIMITS.soonDays} days`,
  upcoming: `Due in ${LIMITS.upcomingDays} days`,
  current: "Current",
  none: "Not recorded",
  done: "Done",
  na: "N/A",
};
/** Most urgent first. */
export const RANK: Record<Status, number> = { overdue: 0, soon: 1, upcoming: 2, none: 3, current: 4, done: 5, na: 6 };

export interface Standing {
  status: Status;
  due?: IsoDate;
  /** Days from today to the due date; negative once past. */
  days?: number;
  last?: Completion;
  /**
   * The deadline that passed before this file was opened, while nothing is recorded for the duty.
   * The desk cannot know whether it was met, so it says so instead of showing only next year's date.
   */
  prior?: IsoDate;
}

/** The schedule a unit is on for a duty: the one it chose, or the duty's own. */
export const scheduleOf = (duty: Duty, record: DutyRecord | undefined): Schedule => (record?.choice && duty.choices?.[record.choice]?.schedule) || duty.schedule;

/**
 * The date a duty is next due by its schedule, ignoring any date the user entered. Undefined when
 * the schedule cannot say: nothing recorded yet for a duty counted from its last completion, a date
 * only the user knows, or a one-time duty.
 */
export function scheduledDue(schedule: Schedule, record: DutyRecord | undefined, addedOn: IsoDate, fiscalYearEnd = 12): IsoDate | undefined {
  const last = record?.history.at(-1);
  if (schedule.kind === "every") return last ? (schedule.unit === "days" ? addDays(last.date, schedule.n) : addMonths(last.date, schedule.n)) : undefined;
  if (!isFixed(schedule)) return undefined;
  const covered = record?.history.findLast((c) => c.covers)?.covers;
  // With nothing recorded, the first deadline on or after the day the file was opened.
  return covered ? nextOccurrence(schedule, covered, fiscalYearEnd) : nextOccurrence(schedule, addedOn, fiscalYearEnd, true);
}

function standingOf(due: IsoDate | undefined, last: Completion | undefined, today: IsoDate, whenNoDue: Status): Standing {
  if (!due) return { status: whenNoDue, last };
  const days = daysBetween(today, due);
  const status: Status = days < 0 ? "overdue" : days <= LIMITS.soonDays ? "soon" : days <= LIMITS.upcomingDays ? "upcoming" : "current";
  return { status, due, days, last };
}

/** Where one duty stands for one subject on a given day. */
export function standing(duty: Duty, record: DutyRecord | undefined, addedOn: IsoDate, today: IsoDate, fiscalYearEnd = 12): Standing {
  if (record?.na) return { status: "na" };
  const schedule = scheduleOf(duty, record);
  const last = record?.history.at(-1);
  const due = record?.due ?? scheduledDue(schedule, record, addedOn, fiscalYearEnd);
  const st = standingOf(due, last, today, last && (schedule.kind === "once" || (schedule.kind === "cycle" && schedule.months === 0)) ? "done" : "none");
  const prior = !last && !record?.due && due && isFixed(schedule) ? previousOccurrence(schedule, due, fiscalYearEnd) : undefined;
  // With a deadline already behind it and nothing on record, "Current" would claim more than the desk knows.
  return prior ? { ...st, prior, status: st.status === "current" ? "none" : st.status } : st;
}

/** Which deadline a completion counts for: decided from its date, or said by the person recording it. */
export type Counts = "auto" | "open" | "earlier";

/**
 * Whether a completion dated `date` counts for the open deadline `open`, whose previous deadline was
 * `before`. A date after the open deadline is late for it. A date before it counts when it is nearer
 * to the open deadline than to the previous one: a filing made two days after last year's deadline
 * is last year's filing, late, and must not make this year's deadline disappear. Monthly deadlines
 * are the exception, because a monthly return is filed in the weeks after the previous one fell due.
 */
function countsForOpen(schedule: Schedule, date: IsoDate, open: IsoDate, before: IsoDate | undefined, fiscalYearEnd = 12): boolean {
  if (!before || date >= open) return true;
  if (date <= before) return false;
  return date >= opensOn(schedule, open, before, fiscalYearEnd);
}

/**
 * The first day a completion can count for the deadline `open`. A report on a period cannot be made
 * before the period ends, so a date before that is an earlier deadline's completion, entered late:
 *   - a monthly return reports on the month before its deadline's month, so it opens on the 1st;
 *   - a deadline counted from the fiscal year end opens the day after that year ends;
 *   - a fixed date each year opens on January 1 of its year, or six months before it when that is
 *     later (a December deadline does not open in January);
 *   - a date someone else sets opens halfway from the one before, or the day after it for cycles
 *     shorter than three months.
 * The person recording a completion can overrule this with "Counts for".
 */
export function opensOn(schedule: Schedule, open: IsoDate, before: IsoDate, fiscalYearEnd = 12): IsoDate {
  const year = must(open).getUTCFullYear();
  if (schedule.kind === "monthly") return ymd(year, must(open).getUTCMonth(), 1);
  if (schedule.kind === "after-year-end") {
    const end = [year - 1, year].map((y) => ymd(y, fiscalYearEnd - 1, "last")).findLast((d) => d < open);
    return end ? addDays(end, 1) : addDays(before, 1);
  }
  if (schedule.kind === "cycle") return schedule.months >= 3 ? addDays(midpoint(before, open), 1) : addDays(before, 1);
  const half = addDays(addMonths(open, -6), 1);
  const january = ymd(year, 0, 1);
  return half > january ? half : january;
}

/**
 * A duty's record after it is completed on `date`.
 *
 * A completion of a duty with deadlines (fixed dates, or a date the user entered that repeats) either
 * satisfies the open deadline or is kept as history only. `counts` says which: "open", "earlier", or
 * "auto" to decide from the date (see countsForOpen). Only a completion that satisfies the open
 * deadline moves the due date on, so entering last year's late filing, or the same filing twice,
 * cannot hide a deadline.
 *
 * `next` is the new date for a duty whose date someone else sets (a renewed license's new expiry).
 */
export function completed(duty: Duty, record: DutyRecord | undefined, addedOn: IsoDate, completion: Completion, fiscalYearEnd = 12, counts: Counts = "auto", next?: IsoDate): DutyRecord {
  const schedule = scheduleOf(duty, record);
  const latest = !record?.history.length || completion.date >= record.history.at(-1)!.date;
  let entry = completion;
  let due = record?.due;
  let day = record?.day;
  if (isFixed(schedule)) {
    const open = scheduledDue(schedule, record, addedOn, fiscalYearEnd);
    const before = open && previousOccurrence(schedule, open, fiscalYearEnd);
    const hit = open && (counts === "open" || (counts === "auto" && latest && countsForOpen(schedule, completion.date, open, before, fiscalYearEnd)));
    if (hit) entry = { ...completion, covers: open };
    if (hit || latest) due = undefined;
  } else if (schedule.kind === "cycle") {
    if (next) {
      // The person entered the new date themselves: it is the next deadline, whatever the cycle says.
      if (due) entry = { ...completion, covers: due };
      due = next;
      day = dayOf(next);
    } else if (due) {
      const anchor = day ?? dayOf(due);
      const before = schedule.months > 0 ? addMonthsOn(due, -schedule.months, anchor) : undefined;
      const hit = counts === "open" || (counts === "auto" && countsForOpen(schedule, completion.date, due, before));
      if (hit) {
        entry = { ...completion, covers: due };
        due = schedule.months > 0 ? addMonthsOn(due, schedule.months, anchor) : undefined;
        day = due ? anchor : undefined;
      }
    }
  } else if (latest) due = undefined;
  const history = [...(record?.history ?? []), entry].sort((a, b) => a.date.localeCompare(b.date));
  const { day: _was, ...rest } = record ?? {};
  return { ...rest, history, due, ...(due && day !== undefined && { day }) };
}

/** Where a person's training in a course stands. */
export function trainingStanding(course: Course, history: Completion[] | undefined, today: IsoDate): Standing {
  const last = history?.at(-1);
  if (!last) return { status: "none" };
  return standingOf(course.months > 0 ? addMonths(last.date, course.months) : undefined, last, today, "done");
}

export function scheduleText(s: Schedule): string {
  const MONTH = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const md = (m: number, d: number) => `${MONTH[m - 1]} ${d}`;
  switch (s.kind) {
    case "every":
      return s.unit === "days" ? `Every ${s.n} days` : s.n % 12 === 0 ? (s.n === 12 ? "Every 12 months" : `Every ${s.n / 12} years`) : `Every ${s.n} months`;
    case "yearly":
      return s.parity ? `By ${md(s.month, s.day)} of each ${s.parity}-numbered year` : `By ${md(s.month, s.day)} each year`;
    case "dates":
      return `By ${s.dates.map(([m, d]) => md(m, d)).join(", ")}`;
    case "monthly":
      return `By day ${s.day} of each month`;
    case "after-year-end":
      return s.days !== undefined
        ? `${s.days} days after the fiscal year ends`
        : s.months
          ? `${s.day === undefined || s.day === "last" ? "The end" : `Day ${s.day}`} of month ${s.months} after the fiscal year ends`
          : "By the end of the fiscal year";
    case "cycle":
      return s.months > 0 ? `On the date you enter, then every ${s.months} months` : "On the date you enter";
    case "once":
      return "Once";
  }
}

// ── The board ────────────────────────────────────────────────────────────────

/** Whether the definition's units are people, who can then take its tests. */
export const unitsArePeople = (def: DeskDefinition) => !!def.unit?.person;

export const orgOf = (s: State): WithId<Subject> | undefined => s.subjects.find((x) => x.kind === "org");
export const fiscalYearEndOf = (s: State) => orgOf(s)?.fiscalYearEnd ?? 12;
export const activeOf = (s: State, kind: Subject["kind"]) => s.subjects.filter((x) => x.kind === kind && !x.archivedOn).sort((a, b) => a.name.localeCompare(b.name));
/** The people who take tests: the units themselves when units are people, the people list otherwise. */
export const takersOf = (def: DeskDefinition, s: State) => (def.courses.length ? activeOf(s, unitsArePeople(def) ? "unit" : "person") : []);

/** An organization's own deadline, as a duty on the organization's record. */
export const ownDuty = (item: WithId<OwnItem>): Duty => ({
  key: `own:${item.id}`,
  name: item.name,
  cite: "Your own deadline",
  scope: "org",
  schedule: { kind: "cycle", months: item.months },
  basis: "default",
  checked: false,
  who: "Whoever you assign",
});

/** The duties a subject owes: the definition's for its kind, plus the organization's own deadlines. */
export function dutiesFor(def: DeskDefinition, s: State, subject: Subject): Duty[] {
  if (subject.kind === "org") return [...def.duties.filter((d) => d.scope === "org"), ...s.items.filter((i) => !i.archivedOn).map(ownDuty)];
  return subject.kind === "unit" ? def.duties.filter((d) => d.scope === "unit") : [];
}

export interface Row {
  subject: WithId<Subject>;
  /** A duty's key, or `course:` and a course's key. */
  key: string;
  name: string;
  cite: string;
  standing: Standing;
}

export interface Board {
  rows: Row[];
  counts: Record<"overdue" | "soon" | "upcoming" | "none", number>;
  /** The most urgent status in each subject's file. */
  worst: Record<string, Status>;
}

export function board(def: DeskDefinition, s: State, today: IsoDate): Board {
  const fye = fiscalYearEndOf(s);
  const takers = new Set(takersOf(def, s).map((t) => t.id));
  const rows: Row[] = [];
  for (const subject of s.subjects.filter((x) => !x.archivedOn)) {
    for (const d of dutiesFor(def, s, subject)) rows.push({ subject, key: d.key, name: d.name, cite: d.cite, standing: standing(d, subject.duties[d.key], subject.addedOn, today, fye) });
    if (takers.has(subject.id)) for (const c of def.courses) rows.push({ subject, key: `course:${c.key}`, name: c.name, cite: c.cite, standing: trainingStanding(c, subject.training[c.key], today) });
  }
  const counts = { overdue: 0, soon: 0, upcoming: 0, none: 0 };
  const worst: Record<string, Status> = {};
  for (const r of rows) {
    const st = r.standing.status;
    if (st in counts) counts[st as keyof typeof counts]++;
    if (worst[r.subject.id] === undefined || RANK[st] < RANK[worst[r.subject.id]!]) worst[r.subject.id] = st;
  }
  rows.sort((a, b) => (a.standing.due ?? "9999").localeCompare(b.standing.due ?? "9999") || RANK[a.standing.status] - RANK[b.standing.status] || a.subject.name.localeCompare(b.subject.name));
  return { rows, counts, worst };
}

const csvCell = (v: string) => {
  // A cell that starts like a formula is run by a spreadsheet, so it is written as text.
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

/** Whether a row belongs on the due list: it has a date, or nothing is recorded for it yet. */
export const onDueList = (r: Row) => !!r.standing.due || r.standing.status === "none";

/**
 * Every item with a due date, earliest first, then every item with nothing recorded yet (no date).
 * An item nobody has recorded is the one most likely to be missed, so it is never left off.
 * Names and dates only: no notes and no signers.
 */
export function dueCsv(def: DeskDefinition, s: State, today: IsoDate): string {
  const lines = board(def, s, today)
    .rows.filter(onDueList)
    .map((r) => [r.subject.kind === "org" ? "Organization" : r.subject.name, r.name, r.cite, r.standing.due ?? "", STATUS_LABEL[r.standing.status], r.standing.last?.date ?? ""].map(csvCell).join(","));
  return ["For,Item,Rule,Due,Status,Last done", ...lines].join("\r\n") + "\r\n";
}

// ── Written tests ────────────────────────────────────────────────────────────

export type Random = (max: number) => number;

function shuffled<T>(list: readonly T[], random: Random): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = random(i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** Choose a course's questions for one person, preferring ones they have not been asked, and shuffle each one's choices. */
export function buildQuestions(course: Course, s: State, subjectId: string, random: Random): Asked[] {
  const seen = new Set(s.tests.filter((t) => t.subject === subjectId && t.course === course.key && t.status !== "withdrawn").flatMap((t) => t.questions.map((q) => q.id)));
  const pick = <T extends { id: string }>(list: T[], n: number) => {
    const mixed = shuffled(list, random);
    return [...mixed.filter((q) => !seen.has(q.id)), ...mixed.filter((q) => seen.has(q.id))].slice(0, n);
  };
  const own = s.questions.filter((q) => q.course === course.key && !q.archivedOn);
  const ask = (q: { id: string; text: string; choices: string[]; why: string; cite?: string }, mine: boolean): Asked => {
    const choices = shuffled(q.choices, random);
    return { id: q.id, text: q.text, choices, answer: choices.indexOf(q.choices[0]!), why: q.why, ...(q.cite && { cite: q.cite }), ...(mine && { own: true as const }) };
  };
  return [...pick(course.questions, course.perTest).map((q) => ask(q, false)), ...pick(own, LIMITS.ownPerTest).map((q) => ask(q, true))];
}

/** Percent correct, rounded down so that a score never reaches a pass mark it missed. */
export const scoreOf = (questions: Asked[], answers: number[]) => Math.floor((questions.filter((q, i) => answers[i] === q.answer).length * 100) / questions.length);

/** The latest test still in progress for a person in a course. */
export const openTest = (s: State, subjectId: string, course: string) => s.tests.findLast((t) => t.subject === subjectId && t.course === course && (t.status === "assigned" || t.status === "submitted"));

// ── What a test-taker may see ────────────────────────────────────────────────

/** A question as the test-taker gets it: no answer and no explanation. */
export interface TakerQuestion {
  text: string;
  choices: string[];
}

/** A question the test-taker missed, shown only after the test is submitted. */
export interface TakerMiss {
  text: string;
  given: string;
  correct: string;
  why: string;
  cite?: string;
}

export interface TakerTest {
  id: string;
  course: string;
  courseName: string;
  status: TestStatus;
  passMark: number;
  count: number;
  assignedOn: IsoDate;
  /** Present only while the test waits to be taken. */
  questions?: TakerQuestion[];
  submittedOn?: IsoDate;
  score?: number;
  missed?: TakerMiss[];
  completedOn?: IsoDate;
}

export interface TakerView {
  orgName: string;
  deskName: string;
  name: string;
  today: IsoDate;
  tests: TakerTest[];
  training: { course: string; name: string; standing: Standing }[];
}

/**
 * Everything a test-taker's page is given, and nothing else: their own name, their employer's
 * name, and their own tests. A waiting test carries its questions without the answers; the answers
 * to missed questions appear only once it has been submitted and can no longer be changed. No other
 * person, no unit, no duty, no signer and none of the organization's own question list is included.
 */
export function takerView(def: DeskDefinition, s: State, subject: WithId<Subject>, orgName: string, today: IsoDate): TakerView {
  const tests = s.tests
    .filter((t) => t.subject === subject.id && t.status !== "withdrawn")
    .map((t): TakerTest => {
      const base = { id: t.id, course: t.course, courseName: def.courses.find((c) => c.key === t.course)?.name ?? t.course, status: t.status, passMark: t.passMark, count: t.questions.length, assignedOn: t.assignedOn };
      if (t.status === "assigned") return { ...base, questions: t.questions.map((q) => ({ text: q.text, choices: [...q.choices] })) };
      return { ...base, submittedOn: t.submittedOn, score: t.score, completedOn: t.completedOn, missed: missedOf(t) };
    });
  return {
    orgName,
    deskName: def.name,
    name: subject.name,
    today,
    tests,
    training: def.courses.map((c) => ({ course: c.key, name: c.name, standing: trainingStanding(c, subject.training[c.key], today) })),
  };
}

/** The questions answered wrongly on a submitted test, with the right answer and why. */
export function missedOf(t: Test): TakerMiss[] {
  if (!t.answers) return [];
  return t.questions.flatMap((q, i) =>
    t.answers![i] === q.answer ? [] : [{ text: q.text, given: q.choices[t.answers![i]!] ?? "", correct: q.choices[q.answer]!, why: q.why, ...(q.cite && { cite: q.cite }) }],
  );
}

// ── Checks on a definition ───────────────────────────────────────────────────

/** What is wrong with a definition, as sentences. Empty when it is sound. Run by the tests over every desk. */
export function definitionProblems(def: DeskDefinition): string[] {
  const out: string[] = [];
  const dup = (keys: string[], what: string) => keys.forEach((k, i) => keys.indexOf(k) !== i && out.push(`${what} "${k}" appears twice`));
  if (!/^[a-z][a-z0-9-]{2,40}$/.test(def.slug)) out.push("slug must be lowercase letters, digits and hyphens");
  dup(def.duties.map((d) => d.key), "duty");
  dup(def.courses.map((c) => c.key), "course");
  if (!def.duties.length) out.push("a desk needs at least one duty");
  for (const d of def.duties) {
    if (!/^[a-z0-9-]+$/.test(d.key)) out.push(`duty key "${d.key}" must be lowercase letters, digits and hyphens`);
    if (d.scope === "unit" && !def.unit) out.push(`duty "${d.key}" is per unit but the desk has no unit`);
    for (const s of [d.schedule, ...Object.values(d.choices ?? {}).map((c) => c.schedule)]) {
      if (s.kind === "every" && (!Number.isInteger(s.n) || s.n < 1)) out.push(`duty "${d.key}" has an interval that is not a positive whole number`);
      if (s.kind === "yearly" && (s.month < 1 || s.month > 12 || s.day < 1 || s.day > 31)) out.push(`duty "${d.key}" has a date that does not exist`);
      if (s.kind === "dates" && (!s.dates.length || s.dates.some(([m, day]) => m < 1 || m > 12 || day < 1 || day > 31))) out.push(`duty "${d.key}" has a date that does not exist`);
      if (s.kind === "monthly" && (s.day < 1 || s.day > 28)) out.push(`duty "${d.key}" needs a day from 1 to 28`);
    }
    if (d.attest && !d.who) out.push(`duty "${d.key}" has a statement but nobody to sign it`);
  }
  for (const c of def.courses) {
    if (!/^[a-z0-9-]+$/.test(c.key)) out.push(`course key "${c.key}" must be lowercase letters, digits and hyphens`);
    if (c.passMark < 1 || c.passMark > 100) out.push(`course "${c.key}" has a pass mark outside 1 to 100`);
    if (c.perTest < 1 || c.perTest > c.questions.length) out.push(`course "${c.key}" asks for more questions than it has`);
    dup(c.questions.map((q) => q.id), `question in "${c.key}"`);
    for (const q of c.questions) {
      if (q.choices.length < 2 || q.choices.length > 4) out.push(`question "${q.id}" needs two to four choices`);
      if (new Set(q.choices.map((x) => x.toLowerCase())).size !== q.choices.length) out.push(`question "${q.id}" repeats a choice`);
      if (!q.why) out.push(`question "${q.id}" has no explanation`);
    }
  }
  return out;
}
