/**
 * Part 135 Currency Desk rules: pure functions with their citations. No model call decides anything.
 *
 * Intervals and the grace month were checked against the eCFR text of each cited section in
 * December 2026, but not by a Part 135 practitioner. An operator's approved training program and
 * operations specifications govern; confirm each interval against them before relying on a date.
 */

import type { Check, Credit, Question, Test } from "./testing";

export type IsoDate = string; // YYYY-MM-DD
export type WithId<T> = T & { id: string };
export type Seat = "PIC" | "SIC";
export const SEATS: Record<Seat, string> = { PIC: "Pilot in command", SIC: "Second in command" };

export interface ItemDef {
  /** A built-in key, or the record id of an operator-defined item. */
  key: string;
  name: string;
  cite?: string;
  /** Calendar months between completions. 0 means the entry is a fixed expiry date. */
  months: number;
  /** One calendar month of grace after the due month. */
  grace: boolean;
  /** Required of pilots in command only. */
  picOnly?: boolean;
  /** Required only of pilots authorized for IFR. */
  ifrOnly?: boolean;
  custom?: boolean;
}

/**
 * Built-in items.
 * - 135.293(a) and (b): written or oral test and competency check each 12 calendar months.
 * - 135.297: instrument proficiency check for a pilot in command under IFR each 6 calendar months.
 * - 135.299: line check for a pilot in command each 12 calendar months.
 * - 135.343 and 135.351: recurrent training each 12 calendar months.
 * - 135.301(a) and 135.323(b): a test, check or training completed in the calendar month before
 *   or after the month it is due counts as completed in the month due. That is the grace month.
 * - Medical certificate: its duration depends on class, age and operation (14 CFR 61.23), so the
 *   operator enters the expiry date.
 */
export const DEFAULT_ITEMS: ItemDef[] = [
  { key: "293a", name: "Knowledge test", cite: "§135.293(a)", months: 12, grace: true },
  { key: "293b", name: "Competency check", cite: "§135.293(b)", months: 12, grace: true },
  { key: "297", name: "Instrument proficiency check", cite: "§135.297", months: 6, grace: true, picOnly: true, ifrOnly: true },
  { key: "299", name: "Line check", cite: "§135.299", months: 12, grace: true, picOnly: true },
  { key: "recurrent", name: "Recurrent training", cite: "§135.351", months: 12, grace: true },
  { key: "medical", name: "Medical certificate", cite: "§61.23", months: 0, grace: false },
];

export const LIMITS = { pilots: 500, customItems: 20, maxMonths: 120, soonDays: 30, upcomingDays: 90 };

/** What the operator recorded for one item. `date` is the completion date, or the expiry date when the item has no interval. */
export interface Entry {
  date?: IsoDate;
  /** The due month kept from an earlier cycle, when a completion was early or in the grace month. */
  due?: IsoDate;
  /** Not applicable to this pilot. */
  na?: boolean;
  /** The day a check was not passed. The pilot may not serve until it is passed (135.301(b)). */
  failedOn?: IsoDate;
}

export type Aircraft = "airplane" | "rotorcraft" | "powered-lift";
export const AIRCRAFT: Record<Aircraft, string> = { airplane: "Airplane", rotorcraft: "Helicopter or other rotorcraft", "powered-lift": "Powered-lift" };

/** The pilot's private link to their own page. The address is signed; `id` changes when a new link replaces an old one. */
export interface PilotLink {
  id: string;
  /** The member who made it. The link works only while that person belongs to the operator. */
  by: string;
  expiresOn: IsoDate;
}

export interface Pilot {
  name: string;
  seat: Seat;
  entries: Record<string, Entry>;
  /** What the pilot flies. It decides which test subjects apply. Absent until confirmed. */
  aircraft?: Aircraft;
  /** Authorized for IFR operations. Absent until confirmed, and then treated as yes. */
  ifr?: boolean;
  link?: PilotLink;
  archivedOn?: IsoDate;
}

export interface CustomItem {
  name: string;
  months: number;
  archivedOn?: IsoDate;
}

export interface Program {
  orgId: string;
  timeZone: string;
}

export interface State {
  program: Program;
  pilots: WithId<Pilot>[];
  items: WithId<CustomItem>[];
  tests: WithId<Test>[];
  checks: WithId<Check>[];
  /** The operator's own knowledge test questions. */
  questions: WithId<Question>[];
  /** Training, tests and checks a pilot has asked the operator to credit. */
  credits: WithId<Credit>[];
}

export type Status = "failed" | "overdue" | "grace" | "soon" | "upcoming" | "current" | "none" | "na";
export const STATUS_LABEL: Record<Status, string> = {
  failed: "Not passed",
  overdue: "Overdue",
  grace: "Grace month",
  soon: "Due in 30 days",
  upcoming: "Due in 90 days",
  current: "Current",
  none: "Not recorded",
  na: "N/A",
};
/** Most urgent first. */
export const RANK: Record<Status, number> = { failed: 0, overdue: 1, grace: 2, soon: 3, upcoming: 4, none: 5, current: 6, na: 7 };

export interface Standing {
  status: Status;
  due?: IsoDate;
  graceEnds?: IsoDate;
  /** Days from today to the due date; negative once past. */
  days?: number;
}

const parse = (s: string | undefined): Date | undefined => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s ?? "");
  if (!m) return undefined;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCMonth() === Number(m[2]) - 1 ? d : undefined;
};
const iso = (d: Date): IsoDate => d.toISOString().slice(0, 10);
/** The last day of a month; `month` may run past 11 and rolls the year. */
const endOfMonth = (year: number, month: number) => new Date(Date.UTC(year, month + 1, 0));

/** Where one item stands for one pilot on a given day. */
export function standing(def: ItemDef, entry: Entry | undefined, today: IsoDate): Standing {
  if (entry?.na) return { status: "na" };
  if (!entry) return { status: "none" };
  if (entry.failedOn) return { status: "failed" };
  let due: Date | undefined;
  let grace: Date | undefined;
  if (def.months > 0) {
    due = parse(entry.due);
    if (!due) {
      const done = parse(entry.date);
      if (!done) return { status: "none" };
      due = endOfMonth(done.getUTCFullYear(), done.getUTCMonth() + def.months);
    }
    if (def.grace) grace = endOfMonth(due.getUTCFullYear(), due.getUTCMonth() + 1);
  } else {
    due = parse(entry.date);
    if (!due) return { status: "none" };
  }
  const now = parse(today);
  if (!now) throw new Error(`Not a date: ${today}`);
  const days = Math.round((due.getTime() - now.getTime()) / 86_400_000);
  const status: Status = days >= 0 ? (days <= LIMITS.soonDays ? "soon" : days <= LIMITS.upcomingDays ? "upcoming" : "current") : grace && now <= grace ? "grace" : "overdue";
  return { status, due: iso(due), graceEnds: grace ? iso(grace) : undefined, days };
}

/** Months from January of year 0, for comparing calendar months. */
const monthIndex = (d: Date) => d.getUTCFullYear() * 12 + d.getUTCMonth();

/**
 * The due date to keep when an item is completed on `date`, or undefined when the ordinary count
 * from the completion month is right. A completion in the month before or after the month it was
 * due counts as made in the due month (135.301(a), 135.323(b)), so the cycle does not move.
 */
export function keptDue(def: ItemDef, previous: Entry | undefined, date: IsoDate): IsoDate | undefined {
  const done = parse(date);
  const was = parse(previous?.date);
  if (!def.grace || !done || !previous || (was && done <= was)) return undefined;
  const due = parse(standing(def, { ...previous, failedOn: undefined }, date).due);
  if (!due || Math.abs(monthIndex(done) - monthIndex(due)) !== 1) return undefined;
  return iso(endOfMonth(due.getUTCFullYear(), due.getUTCMonth() + def.months));
}

/** The first day an item can be completed without moving its due month: the start of the month before it is due. */
export function opensOn(def: ItemDef, st: Standing): IsoDate | undefined {
  const due = parse(st.due);
  return def.grace && due ? iso(new Date(Date.UTC(due.getUTCFullYear(), due.getUTCMonth() - 1, 1))) : undefined;
}

/** The last day of the calendar month `months` after `date`. */
export function monthsAfter(date: IsoDate, months: number): IsoDate {
  const d = parse(date);
  if (!d) throw new Error(`Not a date: ${date}`);
  return iso(endOfMonth(d.getUTCFullYear(), d.getUTCMonth() + months));
}

/** Built-in items followed by the operator's own, without archived ones. */
export const itemDefs = (s: State): ItemDef[] => [
  ...DEFAULT_ITEMS,
  ...s.items.filter((i) => !i.archivedOn).map((i): ItemDef => ({ key: i.id, name: i.name, months: i.months, grace: false, custom: true })),
];

/** Items shown for a pilot. Items for pilots in command, or for IFR, are hidden from others unless one was recorded. */
export const itemsFor = (p: Pilot, defs: ItemDef[]): ItemDef[] => defs.filter((d) => ((!d.picOnly || p.seat === "PIC") && (!d.ifrOnly || p.ifr !== false)) || !!p.entries[d.key]);

export const activePilots = (s: State): WithId<Pilot>[] => s.pilots.filter((p) => !p.archivedOn).sort((a, b) => a.name.localeCompare(b.name));

export interface Row {
  pilot: WithId<Pilot>;
  def: ItemDef;
  standing: Standing;
}

export interface Board {
  /** Every item of every active pilot, grouped by pilot in name order. */
  rows: Row[];
  /** Rows that have a due date, earliest first. */
  due: Row[];
  counts: Record<"overdue" | "grace" | "soon" | "upcoming" | "none", number>;
  /** The most urgent status among each pilot's items. */
  worst: Record<string, Status>;
}

export function board(s: State, today: IsoDate): Board {
  const defs = itemDefs(s);
  const rows: Row[] = [];
  const counts: Board["counts"] = { overdue: 0, grace: 0, soon: 0, upcoming: 0, none: 0 };
  const worst: Record<string, Status> = {};
  for (const pilot of activePilots(s)) {
    worst[pilot.id] = "na";
    for (const def of itemsFor(pilot, defs)) {
      const st = standing(def, pilot.entries[def.key], today);
      rows.push({ pilot, def, standing: st });
      if (st.status === "failed") counts.overdue++;
      else if (st.status in counts) counts[st.status as keyof Board["counts"]]++;
      if (RANK[st.status] < RANK[worst[pilot.id]!]) worst[pilot.id] = st.status;
    }
  }
  const due = rows.filter((r) => r.standing.due).sort((a, b) => a.standing.due!.localeCompare(b.standing.due!) || a.pilot.name.localeCompare(b.pilot.name));
  return { rows, due, counts, worst };
}

/** A cell that a spreadsheet will not run as a formula, quoted for CSV. */
const cell = (v: string) => `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;

/** The due list for a scheduling system or spreadsheet. */
export function dueCsv(s: State, today: IsoDate): string {
  const lines = ["Pilot,Position,Item,Reference,Status,Due,Grace ends"];
  for (const r of board(s, today).due) {
    lines.push([cell(r.pilot.name), r.pilot.seat, cell(r.def.name), cell(r.def.cite ?? ""), cell(STATUS_LABEL[r.standing.status]), r.standing.due ?? "", r.standing.graceEnds ?? ""].join(","));
  }
  return `${lines.join("\r\n")}\r\n`;
}
