/**
 * Part 135 Currency Desk rules: pure functions with their citations. No model call decides anything.
 *
 * Intervals were entered in December 2026 from the regulation text as remembered, not from a
 * fresh read. An operator's approved training program and operations specifications govern;
 * confirm each interval against them before relying on a date.
 */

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
  { key: "297", name: "Instrument proficiency check", cite: "§135.297", months: 6, grace: true, picOnly: true },
  { key: "299", name: "Line check", cite: "§135.299", months: 12, grace: true, picOnly: true },
  { key: "recurrent", name: "Recurrent training", cite: "§135.351", months: 12, grace: true },
  { key: "medical", name: "Medical certificate", cite: "Part 67", months: 0, grace: false },
];

export const LIMITS = { pilots: 500, customItems: 20, maxMonths: 120, soonDays: 30, upcomingDays: 90 };

/** What the operator recorded for one item. `date` is the completion date, or the expiry date when the item has no interval. */
export interface Entry {
  date?: IsoDate;
  /** The due month kept from an earlier cycle, when a completion was early or in the grace month. */
  due?: IsoDate;
  /** Not applicable to this pilot. */
  na?: boolean;
}

export interface Pilot {
  name: string;
  seat: Seat;
  entries: Record<string, Entry>;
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
}

export type Status = "overdue" | "grace" | "soon" | "upcoming" | "current" | "none" | "na";
export const STATUS_LABEL: Record<Status, string> = {
  overdue: "Overdue",
  grace: "Grace month",
  soon: "Due in 30 days",
  upcoming: "Due in 90 days",
  current: "Current",
  none: "Not recorded",
  na: "N/A",
};
/** Most urgent first. */
const RANK: Record<Status, number> = { overdue: 0, grace: 1, soon: 2, upcoming: 3, none: 4, current: 5, na: 6 };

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

/** Built-in items followed by the operator's own, without archived ones. */
export const itemDefs = (s: State): ItemDef[] => [
  ...DEFAULT_ITEMS,
  ...s.items.filter((i) => !i.archivedOn).map((i): ItemDef => ({ key: i.id, name: i.name, months: i.months, grace: false, custom: true })),
];

/** Items shown for a pilot: pilot-in-command items are hidden for a second in command unless one was recorded. */
export const itemsFor = (p: Pilot, defs: ItemDef[]): ItemDef[] => defs.filter((d) => !d.picOnly || p.seat === "PIC" || !!p.entries[d.key]);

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
      if (st.status in counts) counts[st.status as keyof Board["counts"]]++;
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
