import { randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import type { OrgVault } from "@/core/crypto";
import { isIsoDate } from "@/core/dates";
import { withTenant, type Tx } from "@/core/db/client";
import { companyName, createTrial, discardTrial, isTrial, readTrial, updateTrial, type TrialHeader, type TrialVisitor } from "@/core/services/trials";
import type { CompanyDetails } from "@/core/company";
import { carryCompany, lookUpCompany } from "@/core/services/company";
import type { OrgProfile } from "@/core/product";
import { memberships, organizations, p135Log, p135Programs, p135Records } from "@/core/db/schema";
import { NotFoundError, principal, ValidationError, vaultFor, type Actor } from "@/core/services/context";
import { todayIn } from "@/programs/part-120/rules";
import { TIME_ZONES } from "@/programs/part-120/types";
import { dueCsv, itemDefs, LIMITS, SEATS, type CustomItem, type Entry, type IsoDate, type Pilot, type Program, type Seat, type State, type WithId } from "./rules";

export const part135Enabled = (env: NodeJS.ProcessEnv = process.env) => env.P135_ENABLED === "1";

type RecordKind = "pilot" | "item";
const context = (kind: string, id: string) => `p135:${kind}:${id}`;

/** A signed-in member of the operator, or a visitor trying the desk before creating an account. */
export type DeskUser = Actor | TrialVisitor;

const SLUG = "part-135";
interface TrialDesk extends TrialHeader {
  state: State;
  log: LogEntry[];
}
const TRIAL_LOG_LIMIT = 50;

async function loadState(tx: Tx, vault: OrgVault, program: Program): Promise<State> {
  const rows = await tx.select().from(p135Records).where(eq(p135Records.orgId, program.orgId)).orderBy(p135Records.createdAt, p135Records.id);
  const state: State = { program, pilots: [], items: [] };
  for (const r of rows) {
    if (r.kind === "pilot") state.pilots.push({ ...vault.open<Pilot>(r.dataEnc, context(r.kind, r.id)), id: r.id });
    else if (r.kind === "item") state.items.push({ ...vault.open<CustomItem>(r.dataEnc, context(r.kind, r.id)), id: r.id });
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
  const rows = (kind: RecordKind): { id: string }[] => (kind === "pilot" ? desk.state.pilots : desk.state.items);
  return {
    state: desk.state,
    today: todayIn(desk.state.program.timeZone, now),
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
    const { state, company, companyDetails } = await readTrial<TrialDesk>(actor, SLUG);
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
  return createTrial(SLUG, { company, companyDetails: await lookUpCompany(company), state: { program, pilots: [], items: [] }, log: [] } satisfies TrialDesk);
}

/** Start a desk for an organization with everything entered in a trial, then remove the trial. */
export async function saveTrial(actor: Actor, orgId: string, visitor: TrialVisitor): Promise<void> {
  const { state, ...header } = await readTrial<TrialDesk>(visitor, SLUG);
  await enroll(actor, orgId, { timeZone: state.program.timeZone }, state);
  await carryCompany(actor, orgId, header);
  await discardTrial(visitor);
}

/** Start tracking for an organization, optionally with the records of a trial desk. */
export async function enroll(actor: Actor, orgId: string, input: { timeZone?: string }, carried?: Pick<State, "pilots" | "items">): Promise<void> {
  const timeZone = timeZoneOf(input.timeZone);
  await withTenant(principal(actor), async (tx) => {
    const [member] = await tx.select().from(memberships).where(and(eq(memberships.orgId, orgId), eq(memberships.userId, actor.id)));
    if (!member) throw new NotFoundError("Organization not found");
    const [existing] = await tx.select().from(p135Programs).where(eq(p135Programs.orgId, orgId));
    if (existing) fail("This organization already has a Part 135 desk");
    await tx.insert(p135Programs).values({ orgId, timeZone, createdBy: actor.id });
    await tx.insert(p135Log).values({ orgId, actorId: actor.id, type: "enrolled" });
    const rows = [...(carried?.items ?? []).map((row) => ({ kind: "item", row })), ...(carried?.pilots ?? []).map((row) => ({ kind: "pilot", row }))];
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
    if (date && due && due < date) fail("Due-date override cannot be before the date completed");
    const entries = { ...pilot.entries };
    const entry: Entry = { ...(date && { date }), ...(due && { due }), ...(input.na && { na: true }) };
    if (date || due || input.na) entries[def.key] = entry;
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
