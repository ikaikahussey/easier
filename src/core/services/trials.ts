import { and, eq, gt, lt } from "drizzle-orm";
import { openUnowned, randomToken, sealUnowned, sha256 } from "../crypto";
import { withSystem } from "../db/client";
import { trialDesks } from "../db/schema";
import { NotFoundError, ValidationError, type Actor } from "./context";

/**
 * Trial desks: a compliance desk used before there is an account. The whole desk is one blob
 * sealed under the master key and bound to its row. Only the hash of the visitor's token is
 * stored, so the browser that opened the desk is the only one that can reach it. A trial ends
 * 14 days after it is opened unless it is saved to an organization first.
 */
export const TRIAL_DAYS = 14;
export const TRIAL_TTL_MS = TRIAL_DAYS * 24 * 3600_000;
/** Largest desk, as JSON. Room for well over a hundred people; stops anonymous bulk storage. */
export const MAX_TRIAL_BYTES = 256 * 1024;

/** Someone using a desk without an account, identified by the token in their cookie. */
export interface TrialVisitor {
  trialToken: string;
}

/** What every program's trial desk holds besides its own records. */
export interface TrialHeader {
  /** The company the desk is for. Absent on desks opened before the field existed, until it is entered. */
  company?: string;
}

export const COMPANY_MAX = 200;

export function companyName(v: string | undefined): string {
  const name = (v ?? "").trim();
  if (!name) throw new ValidationError(["Company is required"]);
  if (name.length > COMPANY_MAX) throw new ValidationError(["Company is too long"]);
  return name;
}

export const isTrial = (who: Actor | TrialVisitor): who is TrialVisitor => "trialToken" in who;

const context = (program: string, id: string) => `trial:${program}:${id}`;

function seal(program: string, id: string, data: unknown): string {
  if (Buffer.byteLength(JSON.stringify(data)) > MAX_TRIAL_BYTES) throw new ValidationError(["This trial desk is full. Create an account to keep adding to it"]);
  return sealUnowned(data, context(program, id));
}

const live = (visitor: TrialVisitor, program: string) =>
  and(eq(trialDesks.tokenHash, sha256(visitor.trialToken)), eq(trialDesks.program, program), gt(trialDesks.expiresAt, new Date()));

/** Opens a trial and removes any that have expired. */
export async function createTrial(program: string, data: unknown): Promise<TrialVisitor> {
  const trialToken = randomToken();
  const id = crypto.randomUUID();
  const now = Date.now();
  await withSystem(async (tx) => {
    await tx.delete(trialDesks).where(lt(trialDesks.expiresAt, new Date(now)));
    await tx.insert(trialDesks).values({ id, tokenHash: sha256(trialToken), program, dataEnc: seal(program, id, data), expiresAt: new Date(now + TRIAL_TTL_MS) });
  });
  return { trialToken };
}

export async function trialExists(visitor: TrialVisitor, program: string): Promise<boolean> {
  const rows = await withSystem((tx) => tx.select({ id: trialDesks.id }).from(trialDesks).where(live(visitor, program)));
  return rows.length > 0;
}

export async function readTrial<D>(visitor: TrialVisitor, program: string): Promise<D> {
  const [row] = await withSystem((tx) => tx.select().from(trialDesks).where(live(visitor, program)));
  if (!row) throw new NotFoundError("Trial desk not found");
  return openUnowned<D>(row.dataEnc, context(program, row.id));
}

/** Changes a trial in place. The row is locked, so two quick submissions cannot lose one another's changes; a throw saves nothing. */
export async function updateTrial<D, T>(visitor: TrialVisitor, program: string, fn: (data: D) => Promise<T>): Promise<T> {
  return withSystem(async (tx) => {
    const [row] = await tx.select().from(trialDesks).where(live(visitor, program)).for("update");
    if (!row) throw new NotFoundError("Trial desk not found");
    const data = openUnowned<D>(row.dataEnc, context(program, row.id));
    const result = await fn(data);
    await tx.update(trialDesks).set({ dataEnc: seal(program, row.id, data) }).where(eq(trialDesks.id, row.id));
    return result;
  });
}

/** Names the company a trial is for, or corrects the name. */
export async function setTrialCompany(visitor: TrialVisitor, program: string, company: string | undefined): Promise<void> {
  const name = companyName(company);
  await updateTrial<TrialHeader, void>(visitor, program, async (desk) => void (desk.company = name));
}

export async function discardTrial(visitor: TrialVisitor): Promise<void> {
  await withSystem((tx) => tx.delete(trialDesks).where(eq(trialDesks.tokenHash, sha256(visitor.trialToken))));
}
