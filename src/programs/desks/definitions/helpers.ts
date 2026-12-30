import type { BankQuestion, Basis, Course, Duty, Schedule } from "../types";

/** The current text of a section of the Code of Federal Regulations. */
export const ecfr = (title: number, section: string) => `https://www.ecfr.gov/current/title-${title}/section-${section}`;

export const every = (n: number, unit: "days" | "months" = "months"): Schedule => ({ kind: "every", n, unit });
export const yearly = (month: number, day: number, parity?: "odd" | "even"): Schedule => ({ kind: "yearly", month, day, ...(parity && { parity }) });
export const onDates = (...dates: [number, number][]): Schedule => ({ kind: "dates", dates });
export const afterYearEnd = (months: number, day: number | "last" = "last"): Schedule => ({ kind: "after-year-end", months, day });
export const daysAfterYearEnd = (days: number): Schedule => ({ kind: "after-year-end", days });
export const cycle = (months: number): Schedule => ({ kind: "cycle", months });
export const once: Schedule = { kind: "once" };

type DutyInput = Omit<Duty, "scope" | "basis" | "checked"> & { scope?: Duty["scope"]; basis?: Basis; checked?: boolean };

/** A duty owed by the organization, on the rule's own timing, whose text was read. Override what differs. */
export const duty = (d: DutyInput): Duty => ({ scope: "org", basis: "rule", checked: true, ...d });

/** A duty whose timing is the desk's own, because the rule says only "periodically" or sets none. */
export const byDefault = (d: DutyInput): Duty => duty({ basis: "default", ...d });

/** A duty written from general knowledge: the cited text was not read. */
export const unchecked = (d: DutyInput): Duty => duty({ checked: false, ...d });

/** A starter question. The first choice is the correct one. */
export const q = (id: string, text: string, choices: string[], why: string, cite?: string): BankQuestion => ({ id, text, choices, why, ...(cite && { cite }) });

export const course = (c: Omit<Course, "passMark" | "perTest" | "basis" | "checked"> & Partial<Pick<Course, "passMark" | "perTest" | "basis" | "checked">>): Course => ({
  passMark: 80,
  perTest: Math.min(10, c.questions.length),
  basis: "rule",
  checked: true,
  ...c,
});

/** Said on every desk. */
export const COMMON_LIMITS = [
  "Decide whether you are in compliance. The person named in each rule stays responsible.",
  "Give our staff access to your records.",
  "Replace advice from a lawyer, an accountant or your regulator on how a rule applies to you.",
];
