import { and, eq, gt, isNull, lt, or } from "drizzle-orm";
import { normalizeEin } from "@/core/connectors/nonprofit-registry";
import { openSystem, randomToken, sealSystem, sha256 } from "@/core/crypto";
import { withSystem } from "@/core/db/client";
import { startDrafts } from "@/core/db/schema";
import { formSchema } from "@/core/fields";
import { priceEngagement, type ProductDefinition, type Quote } from "@/core/product";
import { isStaff, ValidationError, type Actor } from "@/core/services/context";
import { createEngagement } from "@/core/services/engagements";
import { createOrganization } from "@/core/services/organizations";
import { productStatus, programStatus } from "@/launch";
import { PRODUCTS } from "@/products";
import { PROGRAMS, type ProgramDefinition } from "@/programs";

/**
 * The start-first journey: a visitor picks a service, answers its questions and sees the price
 * before any account exists. The answers wait in `start_drafts`; creating the account is the
 * last step, and it turns the draft into an organization and, for a product, an engagement.
 *
 * Nothing here drafts work, calls AI, or stores uploaded documents. Those begin only after the
 * account exists and its email is confirmed.
 */

export const DRAFT_TTL_MS = 14 * 24 * 3600_000;
const MAX_PAYLOAD_BYTES = 64 * 1024;

export type Line = { kind: "product"; product: ProductDefinition } | { kind: "program"; program: ProgramDefinition };

export function findLine(slug: string): Line | undefined {
  const product = PRODUCTS.find((p) => p.slug === slug);
  if (product) return { kind: "product", product };
  const program = PROGRAMS.find((p) => p.slug === slug);
  return program ? { kind: "program", program } : undefined;
}

export const lineName = (l: Line) => (l.kind === "product" ? l.product.name : l.program.name);
export const lineOpen = (l: Line) => (l.kind === "product" ? productStatus(l.product) : programStatus(l.program));

export interface StartInput {
  org: { name: string; ein?: string; website?: string };
  /** Products only. */
  period?: string;
  intake?: unknown;
}

interface Payload extends StartInput {
  slug: string;
}

export interface StartDraft extends Payload {
  id: string;
  line: Line;
  /** Products only: the flat price for these answers. */
  quote?: Quote;
  expiresAt: Date;
}

const context = (id: string) => `start-draft:${id}`;
const live = () => gt(startDrafts.expiresAt, new Date());

function view(row: typeof startDrafts.$inferSelect): StartDraft | undefined {
  const line = findLine(row.slug);
  if (!line) return undefined;
  const payload = openSystem<Payload>(row.payloadEnc, context(row.id));
  return {
    ...payload,
    id: row.id,
    line,
    quote: line.kind === "product" ? priceEngagement(line.product, payload.intake) : undefined,
    expiresAt: row.expiresAt,
  };
}

/**
 * Validates and saves a visitor's answers. Returns the token to keep in their cookie. Passing
 * the token of a draft not yet attached to a user replaces that draft.
 */
export async function saveStartDraft(slug: string, input: StartInput, token?: string): Promise<string> {
  const line = findLine(slug);
  if (!line) throw new ValidationError(["Unknown service"]);
  const status = lineOpen(line);
  if (!status.open) throw new ValidationError([status.reason]);

  const name = input.org.name?.trim();
  if (!name) throw new ValidationError(["Organization name is required"]);
  let ein: string | undefined;
  if (input.org.ein?.trim()) {
    ein = normalizeEin(input.org.ein);
    if (!ein) throw new ValidationError(["EIN must have 9 digits"]);
  }
  const payload: Payload = { slug, org: { name, ein, website: input.org.website?.trim() || undefined } };
  if (line.kind === "product") {
    const period = formSchema([{ title: "", fields: [line.product.period] }]).safeParse({ period: input.period });
    if (!period.success) throw new ValidationError([`${line.product.period.label} is invalid`]);
    const intake = formSchema(line.product.intake).safeParse(input.intake);
    if (!intake.success) throw new ValidationError(intake.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`));
    payload.period = input.period;
    payload.intake = intake.data;
  }
  if (Buffer.byteLength(JSON.stringify(payload)) > MAX_PAYLOAD_BYTES) throw new ValidationError(["These answers are too long to save"]);

  return withSystem(async (tx) => {
    await tx.delete(startDrafts).where(lt(startDrafts.expiresAt, new Date()));
    const expiresAt = new Date(Date.now() + DRAFT_TTL_MS);
    if (token) {
      const [existing] = await tx
        .select()
        .from(startDrafts)
        .where(and(eq(startDrafts.tokenHash, sha256(token)), isNull(startDrafts.userId), isNull(startDrafts.orgId), live()));
      if (existing) {
        await tx
          .update(startDrafts)
          .set({ slug, payloadEnc: sealSystem(payload, context(existing.id)), expiresAt })
          .where(eq(startDrafts.id, existing.id));
        return token;
      }
    }
    const id = crypto.randomUUID();
    const fresh = randomToken();
    await tx.insert(startDrafts).values({ id, tokenHash: sha256(fresh), slug, payloadEnc: sealSystem(payload, context(id)), expiresAt });
    return fresh;
  });
}

/** The draft a visitor's cookie points to, or the one already attached to this user. */
export async function findStartDraft(by: { token?: string; userId?: string }): Promise<StartDraft | undefined> {
  if (!by.token && !by.userId) return undefined;
  return withSystem(async (tx) => {
    const conditions = [
      by.token ? eq(startDrafts.tokenHash, sha256(by.token)) : undefined,
      by.userId ? eq(startDrafts.userId, by.userId) : undefined,
    ].filter((c) => c !== undefined);
    const rows = await tx
      .select()
      .from(startDrafts)
      .where(and(or(...conditions), live()))
      .orderBy(startDrafts.createdAt);
    // A draft attached to someone else is not this visitor's, whatever their cookie says.
    const row = rows.filter((r) => !r.userId || r.userId === by.userId).pop();
    return row ? view(row) : undefined;
  });
}

/** Binds the cookie's draft to the account, so it can be finished from any device. */
export async function attachStartDraft(token: string, userId: string): Promise<void> {
  await withSystem(async (tx) => {
    const [row] = await tx
      .select()
      .from(startDrafts)
      .where(and(eq(startDrafts.tokenHash, sha256(token)), isNull(startDrafts.userId), live()));
    if (!row) return;
    // One pending draft per account: the newest replaces any older one not yet begun.
    await tx.delete(startDrafts).where(and(eq(startDrafts.userId, userId), isNull(startDrafts.orgId)));
    await tx.update(startDrafts).set({ userId }).where(eq(startDrafts.id, row.id));
  });
}

export async function discardStartDraft(userId: string): Promise<void> {
  await withSystem((tx) => tx.delete(startDrafts).where(eq(startDrafts.userId, userId)));
}

/**
 * Turns the account's draft into an organization and, for a product, an engagement. Returns
 * where to send the user, or undefined when there is no draft. Throws what `createOrganization`
 * and `createEngagement` throw: an unconfirmed email, unaccepted terms, a closed line.
 */
export async function claimStartDraft(actor: Actor): Promise<string | undefined> {
  if (isStaff(actor)) return undefined;
  const row = await withSystem(async (tx) => {
    const rows = await tx.select().from(startDrafts).where(and(eq(startDrafts.userId, actor.id), live())).orderBy(startDrafts.createdAt);
    return rows.pop();
  });
  const draft = row && view(row);
  if (!row || !draft) return undefined;

  let orgId = row.orgId;
  if (!orgId) {
    orgId = (await createOrganization(actor, draft.org)).id;
    await withSystem((tx) => tx.update(startDrafts).set({ orgId }).where(eq(startDrafts.id, row.id)));
  }
  const dest =
    draft.line.kind === "product"
      ? `/engagements/${await createEngagement(actor, { orgId, product: draft.slug, period: draft.period!, intake: draft.intake })}`
      : draft.line.program.href(orgId);
  await withSystem((tx) => tx.delete(startDrafts).where(eq(startDrafts.id, row.id)));
  return dest;
}
