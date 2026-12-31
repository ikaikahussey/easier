/**
 * Compliance desks built from a definition: the duties a rule puts on a business on a schedule,
 * who has to sign each one, and the written tests its people take. One engine (rules.ts,
 * service.ts) and one set of pages run every definition in `definitions/`.
 *
 * Like the Part 120 and Part 135 desks these are programs, not products: the client's own
 * responsible person records each completion and signs it. Nothing here decides compliance.
 */
import type { ProgramPricing } from "../pricing";

export type IsoDate = string; // YYYY-MM-DD
export type WithId<T> = T & { id: string };

/** `rule`: the cited text sets the timing. `default`: it says only "periodically" or sets none, and the desk asks at this interval. */
export type Basis = "rule" | "default";

export type Schedule =
  /** Counted from the last completion. */
  | { kind: "every"; n: number; unit: "days" | "months" }
  /** A fixed date each year, or every second year when `parity` is given. */
  | { kind: "yearly"; month: number; day: number; parity?: "odd" | "even" }
  /** Several fixed dates each year. */
  | { kind: "dates"; dates: [month: number, day: number][] }
  /** The same day each month. */
  | { kind: "monthly"; day: number }
  /** Counted from the end of the organization's fiscal year: a day of a later month, or a number of days. */
  | { kind: "after-year-end"; months?: number; day?: number | "last"; days?: number }
  /** A date someone else sets (a state, a contract). The user enters it, and it repeats every `months`; 0 for a single date. */
  | { kind: "cycle"; months: number }
  /** Done one time. */
  | { kind: "once" };

export interface Duty {
  key: string;
  name: string;
  /** The citation as written, such as "16 CFR 314.4(i)". */
  cite: string;
  /** Where the cited text can be read. */
  url?: string;
  /** Whether it is owed once by the organization or by each unit (site, driver, state). */
  scope: "org" | "unit";
  schedule: Schedule;
  /** Other schedules a unit may be on instead, such as a filing frequency. The key is stored with the unit. */
  choices?: Record<string, { label: string; schedule: Schedule }>;
  basis: Basis;
  /** True when the cited text was read while this definition was written. False means general knowledge. */
  checked: boolean;
  /** Who has to do or sign it, in the rule's terms. */
  who: string;
  /** The statement the signer confirms. Present where the rule names a person who signs or certifies. */
  attest?: string;
  /** The date is an expiry (a license, a credential): recording it means it was renewed, so the new date is asked for. */
  renews?: true;
  note?: string;
}

/** A starter question. The first choice is the correct one. */
export interface BankQuestion {
  id: string;
  text: string;
  choices: string[];
  why: string;
  cite?: string;
}

export interface Course {
  key: string;
  name: string;
  cite: string;
  url?: string;
  /** Months until it is due again; 0 when it is given once. */
  months: number;
  basis: Basis;
  checked: boolean;
  /** Who has to give the training or certify the test. */
  who: string;
  /** The statement that person confirms when certifying a passed test. `{name}` is the test-taker. */
  attest: string;
  passMark: number;
  /** Starter questions put on each test. */
  perTest: number;
  questions: BankQuestion[];
  note?: string;
}

export interface DeskDefinition {
  /** Also the public address. */
  slug: string;
  name: string;
  tagline: string;
  /** Who it is for and under which rule, shown above the title. */
  audience: string;
  /** Who is responsible for the work. */
  signedBy: string;
  pricing: ProgramPricing & { basis: string };
  /** What the desk keeps one file for, when duties are owed per site, driver, state and so on. */
  unit?: { singular: string; plural: string; /** A unit is a person, who can also take tests. */ person?: boolean; detail?: string };
  duties: Duty[];
  courses: Course[];
  doesNot: string[];
  /** What was read at its source and what was not. */
  reviewed: string;
}

// ── What a desk stores ───────────────────────────────────────────────────────

export interface Completion {
  /** The day it was done. */
  date: IsoDate;
  /** The deadline it satisfied, for a duty on fixed dates. */
  covers?: IsoDate;
  /** The person who did or signed it, as entered. */
  by: string;
  title?: string;
  attested?: true;
  note?: string;
  /** The written test behind a training completion. */
  test?: string;
}

export interface DutyRecord {
  /** Oldest first. */
  history: Completion[];
  /** A due date entered by the user. It replaces the computed one until the next completion. */
  due?: IsoDate;
  /** The day of the month a repeating entered date falls on, so that the 31st does not slide to the 28th. */
  day?: number;
  /** Why it does not apply. */
  na?: string;
  choice?: string;
}

export interface TakerLink {
  id: string;
  /** The member who made it. The link reads as that member. */
  by: string;
  expiresOn: IsoDate;
}

export type SubjectKind = "org" | "unit" | "person";

/** The organization itself, a unit, or a person who takes tests. */
export interface Subject {
  kind: SubjectKind;
  name: string;
  detail?: string;
  addedOn: IsoDate;
  archivedOn?: IsoDate;
  duties: Record<string, DutyRecord>;
  /** Training completions by course, oldest first. */
  training: Record<string, Completion[]>;
  link?: TakerLink;
  /** The month the fiscal year ends, on the organization's own record. December when absent. */
  fiscalYearEnd?: number;
}

/** A deadline of the organization's own, such as a grant report or a state permit. */
export interface OwnItem {
  name: string;
  /** Months until it repeats; 0 for a single date. */
  months: number;
  archivedOn?: IsoDate;
}

/** A question the organization wrote. The first choice is correct. */
export interface OwnQuestion {
  course: string;
  text: string;
  choices: string[];
  why: string;
  archivedOn?: IsoDate;
}

/** A question as it was put to someone. Kept with the test, so later edits do not change the record. */
export interface Asked {
  id: string;
  text: string;
  choices: string[];
  /** Index of the correct choice. Never sent to the person taking the test. */
  answer: number;
  why: string;
  cite?: string;
  own?: true;
}

export type TestStatus = "assigned" | "submitted" | "failed" | "certified" | "withdrawn";
export const TEST_STATUS: Record<TestStatus, string> = {
  assigned: "Waiting for the test-taker",
  submitted: "Passed, waiting to be certified",
  failed: "Below the pass mark",
  certified: "Certified",
  withdrawn: "Withdrawn",
};

export interface Signer {
  name: string;
  title: string;
}

export interface Test {
  subject: string;
  course: string;
  status: TestStatus;
  questions: Asked[];
  passMark: number;
  assignedOn: IsoDate;
  submittedOn?: IsoDate;
  answers?: number[];
  score?: number;
  /** The test-taker confirmed they are the named person and answered alone. */
  statement?: true;
  certifiedBy?: Signer;
  completedOn?: IsoDate;
}

export interface Program {
  orgId: string;
  slug: string;
  timeZone: string;
}

export interface State {
  program: Program;
  subjects: WithId<Subject>[];
  items: WithId<OwnItem>[];
  tests: WithId<Test>[];
  questions: WithId<OwnQuestion>[];
}

export const LIMITS = {
  subjects: 500,
  ownItems: 20,
  ownQuestions: 200,
  ownPerTest: 8,
  /** Completions one duty can hold. Nothing is dropped: past this the desk refuses and says so. */
  history: 600,
  maxMonths: 120,
  soonDays: 30,
  upcomingDays: 90,
  /** A test-taker's link stops working after this many days. */
  linkDays: 30,
};
