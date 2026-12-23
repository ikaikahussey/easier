/**
 * Knowledge tests, flight checks and the pilot walkthrough: pure functions with their citations.
 *
 * What the software may do and what a person must do (read December 2026):
 * - 135.293(a): the knowledge test is written or oral and is "given by the Administrator or an
 *   authorized check pilot". 135.293(f): that person certifies each pilot who passes. So the desk
 *   builds, presents and scores the written test, and nothing counts until a check pilot has
 *   covered the remaining subjects and certified it.
 * - 135.293(b), 135.297, 135.299: flight checks. Only a check pilot or the FAA can give one. The desk
 *   supplies the form, checks that it is complete, and works out the next due date.
 * - 135.293(d): an instrument proficiency check may stand in for the competency check, for the type
 *   of aircraft used in it.
 * - 135.301(b): a pilot who does not pass a check may not serve until it is passed.
 */
import { SUBJECTS, STARTER, type BankQuestion, type Subject } from "./questions";
import { DEFAULT_ITEMS, itemsFor, itemDefs, monthsAfter, opensOn, RANK, standing, type IsoDate, type ItemDef, type Pilot, type Standing, type State, type WithId } from "./rules";

export { SUBJECTS, type Subject };

/** An operator's own question. The first choice is correct, as in the starter bank. */
export interface Question {
  subject: Subject;
  text: string;
  choices: string[];
  why: string;
  archivedOn?: IsoDate;
}

/** A question as it was put to a pilot. Kept with the test, so later edits do not change the record. */
export interface AskedQuestion {
  id: string;
  subject: Subject;
  text: string;
  choices: string[];
  /** Index of the correct choice. */
  answer: number;
  why: string;
  cite?: string;
  /** Written by the operator. */
  own?: boolean;
}

/** The person who gave a test or check, as entered. */
export interface CheckPilot {
  name: string;
  certificate: string;
}

export type Coverage = "written" | "oral" | "both" | "none";
export const COVERAGE: Record<Coverage, string> = { written: "Written test", oral: "Orally", both: "Written and orally", none: "Nothing new to cover" };

export type TestStatus = "assigned" | "submitted" | "failed" | "certified" | "withdrawn";
export const TEST_STATUS: Record<TestStatus, string> = {
  assigned: "Waiting for the pilot",
  submitted: "Waiting for a check pilot",
  failed: "Below the pass mark",
  certified: "Certified",
  withdrawn: "Withdrawn",
};

export interface Test {
  pilot: string;
  status: TestStatus;
  questions: AskedQuestion[];
  /** Percent needed to pass. The regulation sets none; the operator's training program does. */
  passMark: number;
  assignedOn: IsoDate;
  submittedOn?: IsoDate;
  /** Chosen index for each question. */
  answers?: number[];
  score?: number;
  certifiedBy?: CheckPilot;
  completedOn?: IsoDate;
  coverage?: Partial<Record<Subject, Coverage>>;
}

export type FlightItem = "293b" | "297" | "299";
export const isFlightItem = (k: string): k is FlightItem => k === "293b" || k === "297" || k === "299";
export type Mark = "S" | "U" | "N";
export const MARK: Record<Mark, string> = { S: "Satisfactory", U: "Not satisfactory", N: "Not evaluated" };

export interface Check {
  pilot: string;
  item: FlightItem;
  date: IsoDate;
  aircraft: string;
  /** Simulator or training device, or the route and airports for a line check. */
  details?: string;
  marks: Record<string, Mark>;
  passed: boolean;
  /** An instrument proficiency check also counted as the competency check. */
  alsoCompetency?: boolean;
  checkedBy: CheckPilot;
  notes?: string;
}

export const TEST_LIMITS = { perSubject: 4, regulations: 8, ownPerSubject: 8, questions: 200, defaultPassMark: 80, linkDays: 90 };

/** Rotorcraft and powered-lift share the subjects and maneuvers in 135.293(a)(9) and (c). */
const rotary = (p: Pilot) => p.aircraft === "rotorcraft" || p.aircraft === "powered-lift";

/** The subjects in 135.293(a) that apply to a pilot. */
export const subjectsFor = (p: Pilot): Subject[] => (Object.keys(SUBJECTS) as Subject[]).filter((k) => k !== "9" || rotary(p));

/** Whether a starter question suits a pilot. Rules that differ for airplanes and helicopters are not put to powered-lift pilots. */
const suits = (q: BankQuestion, p: Pilot) => (!q.ifr || p.ifr !== false) && (!q.only || q.only === p.aircraft || (q.subject === "9" && rotary(p)));

export type Random = (max: number) => number;

function shuffled<T>(list: readonly T[], random: Random): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = random(i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** Choose questions for a pilot, by subject, preferring ones the pilot has not been asked before. */
export function buildQuestions(s: State, p: WithId<Pilot>, random: Random): AskedQuestion[] {
  const seen = new Set(s.tests.filter((t) => t.pilot === p.id && t.status !== "withdrawn").flatMap((t) => t.questions.map((q) => q.id)));
  const pick = <T extends { id: string }>(list: T[], n: number) => {
    const mixed = shuffled(list, random);
    return [...mixed.filter((q) => !seen.has(q.id)), ...mixed.filter((q) => seen.has(q.id))].slice(0, n);
  };
  const own = s.questions.filter((q) => !q.archivedOn);
  return subjectsFor(p).flatMap((subject) => {
    const starter = pick(STARTER.filter((q) => q.subject === subject && suits(q, p)), subject === "1" ? TEST_LIMITS.regulations : TEST_LIMITS.perSubject);
    const theirs = pick(own.filter((q) => q.subject === subject), TEST_LIMITS.ownPerSubject).map((q) => ({ ...q, cite: undefined, own: true }));
    return [...starter, ...theirs].map((q): AskedQuestion => {
      const choices = shuffled(q.choices, random);
      return { id: q.id, subject, text: q.text, choices, answer: choices.indexOf(q.choices[0]!), why: q.why, ...(q.cite && { cite: q.cite }), ...("own" in q && { own: true }) };
    });
  });
}

/** Percent correct, rounded down so that a score never reaches a pass mark it missed. */
export const scoreOf = (questions: AskedQuestion[], answers: number[]) => Math.floor((questions.filter((q, i) => answers[i] === q.answer).length * 100) / questions.length);

export const missed = (t: Test) => (t.answers ? t.questions.filter((q, i) => t.answers![i] !== q.answer) : []);

/**
 * How a check pilot may say a subject was covered. The written test can stand alone only where it
 * asked about the subject. The operator's manual and operations specifications, each aircraft and
 * its loading are the operator's own, so for those it must have asked the operator's own questions.
 */
export function coverageChoices(t: Test, subject: Subject): Coverage[] {
  const asked = t.questions.filter((q) => q.subject === subject);
  const written = subject === "1" || subject === "2" || subject === "3" ? asked.some((q) => q.own) : asked.length > 0;
  return [...(written ? (["written"] as const) : []), "oral", ...(asked.length ? (["both"] as const) : []), ...(subject === "8" ? (["none"] as const) : [])];
}

export interface Maneuver {
  key: string;
  name: string;
  /** Must be satisfactory to pass. The check pilot decides the extent of the rest. */
  required: boolean;
}

/** The parts of each check, from the cited paragraph. The operator's approved program may require more. */
export function maneuversFor(item: FlightItem, p: Pilot): Maneuver[] {
  const m = (key: string, name: string, required = false): Maneuver => ({ key, name, required });
  if (item === "293b")
    return [
      m("ground", "Preflight and ground operations"),
      m("takeoff", "Takeoffs and departures"),
      m("flight", "In-flight maneuvers"),
      m("landing", "Approaches and landings"),
      m("emergency", "Emergency and abnormal procedures"),
      ...(rotary(p) ? [m("iimc", "Recovery to visual conditions after inadvertent instrument conditions, §135.293(c)", true)] : []),
    ];
  if (item === "297")
    return [
      m("equipment", "Oral or written equipment test", true),
      m("navigation", "Navigation by instruments", true),
      m("emergency", "Recovery from simulated emergencies", true),
      m("approaches", "Standard instrument approaches", true),
      m("straight", "Straight-in approach"),
      m("circling", "Circling approach"),
      m("missed", "Missed approach"),
      m("autopilot", "With and without the autopilot, if used in place of a second in command, §135.297(g)"),
    ];
  return [
    m("route", "Flight over a route segment", true),
    m("airports", "Takeoffs and landings at a representative airport", true),
    m("airway", "Civil airway or approved off-airway route", p.ifr !== false),
    m("duties", "Duties and responsibilities of a pilot in command", true),
  ];
}

export type MedicalClass = "first" | "second";

/**
 * When a medical certificate stops covering part 135 flying, from 61.23(d). A pilot in command who
 * needs an airline transport pilot certificate (135.243(a)) needs a first-class certificate, good for
 * 12 months, or 6 if the pilot was 40 or older at the examination. Other pilots need first or
 * second class, good for 12 months. Undefined when the class is not enough.
 */
export function medicalExpiry(input: { class: MedicalClass; examOn: IsoDate; over40: boolean; atpRequired: boolean }): IsoDate | undefined {
  if (input.atpRequired && input.class !== "first") return undefined;
  return monthsAfter(input.examOn, input.atpRequired && input.over40 ? 6 : 12);
}

// ── Outside training a pilot asks to have credited ───────────────────────────

/**
 * Who gave the training, test or check. Only the certificate holder, another part 135 certificate
 * holder, or a part 142 training center may give it, the last two under a contract or other
 * arrangement (135.324(a)). The FAA reads crediting another carrier's training without one as
 * contrary to part 135 (Chief Counsel letter to CAS Aviation Services, faa.gov/media/12941).
 */
export type Provider = "employer" | "part135" | "part142" | "other";
export const PROVIDER: Record<Provider, string> = {
  employer: "This employer",
  part135: "Another part 135 certificate holder",
  part142: "A part 142 training center",
  other: "Someone else, or on my own",
};

export type CreditStatus = "submitted" | "credited" | "declined";
export const CREDIT_STATUS: Record<CreditStatus, string> = { submitted: "Waiting for the employer", credited: "Credited", declined: "Not credited" };

export interface Credit {
  pilot: string;
  item: string;
  /** The item's name when submitted. */
  name: string;
  /** The day it was completed, or the day of the medical examination. */
  date: IsoDate;
  provider?: Provider;
  /** Who gave it, such as the training center's name. */
  givenBy?: string;
  /** For a medical certificate. */
  medical?: { class: MedicalClass; over40: boolean };
  notes?: string;
  status: CreditStatus;
  submittedOn: IsoDate;
  decidedOn?: IsoDate;
  /** The person at the employer who decided. */
  decidedBy?: string;
  reason?: string;
}

/**
 * Whether an employer may credit a submission, and what it has to confirm. `blocked` says why it
 * cannot. An operator's own item follows no rule known here, so the employer confirms its basis.
 */
export function creditBasis(credit: Credit): { blocked: string } | { confirm: string } {
  if (credit.item === "medical") return { confirm: "I have seen the medical certificate, and the class and examination date match it." };
  const builtIn = DEFAULT_ITEMS.some((d) => d.key === credit.item);
  if (!builtIn) return { confirm: "I have the written record, and our approved program lets us accept it." };
  if (credit.provider === "employer") return { confirm: "Our own records show this, given by our qualified instructor or authorized check pilot." };
  if (credit.provider === "part135" || credit.provider === "part142")
    return { confirm: "We have a contract or other arrangement with this provider under §135.324, our FAA-approved training program covers it, and I have the written record." };
  return { blocked: "This cannot be credited. Only the employer, another part 135 certificate holder or a part 142 training center may give it, the last two under a contract or other arrangement (§135.324)." };
}

// ── Walkthrough ──────────────────────────────────────────────────────────────

export type StepState = "now" | "waiting" | "done";
export type StepAction =
  | { kind: "profile" }
  | { kind: "assign" }
  | { kind: "take"; test: string }
  | { kind: "certify"; test: string }
  | { kind: "check"; item: FlightItem }
  | { kind: "medical" }
  | { kind: "date" };

export interface Step {
  key: string;
  title: string;
  cite?: string;
  state: StepState;
  standing?: Standing;
  /** Who has to act. */
  who: string;
  /** What the operator is told to do. */
  operator: string;
  /** What the pilot is told to do. */
  pilot: string;
  action: StepAction;
}

const OPEN: Standing["status"][] = ["failed", "overdue", "grace", "soon", "none"];

const DATE_STEP = {
  operator: "Record the day it was completed.",
  pilot: "Complete this with your operator. They record the date.",
};

/** What a pilot still has to do, most urgent first, then what is done. */
export function walkthrough(s: State, p: WithId<Pilot>, today: IsoDate): Step[] {
  const steps: Step[] = itemsFor(p, itemDefs(s)).map((def) => {
    const st = standing(def, p.entries[def.key], today);
    return { key: def.key, title: def.name, cite: def.cite, standing: st, state: OPEN.includes(st.status) ? "now" : "done", ...describe(s, p, def, st) } satisfies Step;
  });
  const order = (x: Step) => (x.state === "done" ? 100 : 0) + RANK[x.standing!.status];
  steps.sort((a, b) => order(a) - order(b));
  if (p.aircraft === undefined || p.ifr === undefined)
    steps.unshift({
      key: "profile",
      title: "Confirm what this pilot flies",
      state: "now",
      who: "Operator",
      operator: "The aircraft and IFR authority decide which test subjects and checks apply.",
      pilot: "Your operator has to confirm what you fly before a test can be assigned.",
      action: { kind: "profile" },
    });
  return steps;
}

/** The latest test that is still in progress for a pilot. */
export const openTest = (s: State, pilot: string) => s.tests.findLast((t) => t.pilot === pilot && (t.status === "assigned" || t.status === "submitted"));

function describe(s: State, p: WithId<Pilot>, def: ItemDef, st: Standing): Pick<Step, "who" | "operator" | "pilot" | "action"> & { state?: StepState } {
  if (def.key === "293a") {
    const t = openTest(s, p.id);
    if (t?.status === "assigned")
      return { who: "Pilot", state: "now", operator: "The test is assigned. The pilot takes it from their private link, or on this device.", pilot: "Your test is ready. Answer every question, then submit it once.", action: { kind: "take", test: t.id } };
    if (t)
      return { who: "Check pilot", state: "now", operator: `The pilot scored ${t.score}%. A check pilot reviews it, covers the remaining subjects orally, and certifies it.`, pilot: "You passed the written part. A check pilot has to finish and certify the test.", action: { kind: "certify", test: t.id } };
    const last = s.tests.findLast((x) => x.pilot === p.id && x.status !== "withdrawn");
    const again = last?.status === "failed" ? `The last test scored ${last.score}%, below the ${last.passMark}% pass mark. Review the missed questions with the pilot, then assign another. ` : "";
    return { who: "Operator", operator: `${again}Assign the written test. A check pilot certifies it afterward.`, pilot: `${last?.status === "failed" ? "Your last test was below the pass mark. " : ""}Your operator assigns the test and it will appear here.`, action: { kind: "assign" } };
  }
  if (isFlightItem(def.key)) {
    const stop = st.status === "failed" ? "The last check was not passed. The pilot may not serve until it is. " : "";
    return {
      who: "Check pilot",
      operator: `${stop}Schedule it with a check pilot, who completes the form below after the flight.`,
      pilot: `${st.status === "failed" ? "Your last check was not passed, and you may not serve until it is. " : ""}Arrange this flight with your operator and an authorized check pilot. It cannot be done online.`,
      action: { kind: "check", item: def.key },
    };
  }
  if (def.key === "medical")
    return { who: "Pilot", operator: "The pilot sees an aviation medical examiner. Enter the new certificate and the desk works out when it expires.", pilot: "See an aviation medical examiner, then give your operator the new certificate.", action: { kind: "medical" } };
  if (def.key === "recurrent")
    return { who: "Operator", operator: "Give the training in your approved program, then record the day it was completed.", pilot: "Complete recurrent training with your operator. They record the date.", action: { kind: "date" } };
  return { who: "Operator", ...DATE_STEP, action: { kind: "date" } };
}

/** The line under a finished step: when it is next due and how early it can be done. */
export function nextText(def: ItemDef, st: Standing): string {
  if (!st.due) return "";
  const opens = opensOn(def, st);
  return def.months > 0 ? `Due by ${st.due}.${opens ? ` Done on or after ${opens}, it keeps the same due month.` : ""}` : `Expires ${st.due}.`;
}
