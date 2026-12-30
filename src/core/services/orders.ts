import { and, desc, eq, lt, or } from "drizzle-orm";
import { randomToken, sha256 } from "../crypto";
import { withSystem, type Tx } from "../db/client";
import { orders } from "../db/schema";
import { getOffer, type Offer } from "../offers";
import { paidCheckout, paymentPageUrl, PayError } from "../pay";
import { ForbiddenError, getDeps, NotFoundError, ValidationError, type Actor } from "./context";
import { companyName } from "./trials";

/**
 * Orders: one-time work bought at /pay/<offer> and paid on Easier Pay's page before it starts.
 *
 * The buyer has no account. Starting an order stores who is buying and opens a payment page; the
 * order's own page is reached by a token that only the buyer's browser and the payment page's
 * return address hold. An order becomes paid in one of two ways, whichever comes first: the signed
 * event Easier Pay forwards to /api/easier, or a status check when the buyer comes back.
 * Nothing here reads or stores a card.
 */
export const paymentsOpen = (): boolean => !!getDeps().pay;

/** An unpaid order is removed this long after it was started. */
export const UNPAID_DAYS = 30;
const UNPAID_TTL_MS = UNPAID_DAYS * 24 * 3600_000;

export const NAME_MAX = 200;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const FAILED = "The payment page could not be opened. You have not been charged. Please try again.";

export interface OrderInput {
  company?: string;
  name?: string;
  email?: string;
  headcount?: string;
}

export interface OrderView {
  id: string;
  /** Short form of the ID, for the buyer to quote. */
  reference: string;
  offer: Offer;
  amountCents: number;
  company: string;
  contactName: string;
  email: string;
  headcount: number;
  status: "open" | "paid";
  paidAt?: Date;
  createdAt: Date;
}

type Row = typeof orders.$inferSelect;

function view(row: Row): OrderView {
  const offer = getOffer(row.offer);
  if (!offer) throw new NotFoundError("Order not found");
  return {
    id: row.id,
    reference: row.id.slice(0, 8).toUpperCase(),
    offer,
    amountCents: row.amountCents,
    company: row.company,
    contactName: row.contactName,
    email: row.email,
    headcount: row.headcount,
    status: row.status,
    ...(row.paidAt ? { paidAt: row.paidAt } : {}),
    createdAt: row.createdAt,
  };
}

function pay() {
  const client = getDeps().pay;
  if (!client) throw new NotFoundError("Payments are not open");
  return client;
}

/** The addresses the payment page sends the buyer back to. */
const returnUrls = (baseUrl: string, token: string) => {
  const page = `${baseUrl.replace(/\/+$/, "")}/pay/order/${token}`;
  return { successUrl: `${page}?returned=1`, cancelUrl: `${page}?cancelled=1` };
};

async function openPaymentPage(order: { id: string; offer: Offer; amountCents: number; company: string; email: string }, baseUrl: string, token: string) {
  try {
    const r = await pay().checkout({
      amountCents: order.amountCents,
      description: `${order.offer.name} for ${order.company}`.slice(0, 250),
      reference: order.id,
      customerEmail: order.email,
      ...returnUrls(baseUrl, token),
    });
    return { checkoutId: r.checkoutId, url: paymentPageUrl(r.url) };
  } catch (err) {
    if (!(err instanceof PayError)) throw err;
    console.error(`[orders] payment page for order ${order.id} failed: ${err.status} ${err.code} ${err.message}`);
    throw new ValidationError([FAILED]);
  }
}

/** Starts an order and returns the payment page to send the buyer to, with the token of the order's own page. */
export async function startOrder(offerSlug: string, input: OrderInput, baseUrl: string, now = new Date()): Promise<{ token: string; url: string }> {
  const offer = getOffer(offerSlug);
  if (!offer) throw new NotFoundError("Offer not found");
  pay();
  const issues: string[] = [];
  let company = "";
  try {
    company = companyName(input.company);
  } catch (err) {
    if (!(err instanceof ValidationError)) throw err;
    issues.push(...err.issues);
  }
  const contactName = (input.name ?? "").trim();
  if (!contactName) issues.push("Your name is required");
  else if (contactName.length > NAME_MAX) issues.push("Your name is too long");
  const email = (input.email ?? "").trim().toLowerCase();
  if (!EMAIL_RE.test(email) || email.length > 320) issues.push("Enter a work email address");
  const raw = (input.headcount ?? "").trim();
  const headcount = /^\d{1,4}$/.test(raw) ? Number(raw) : NaN;
  if (!(headcount >= 1)) issues.push(`Enter the number of ${offer.counted}`);
  else if (headcount > offer.upTo) issues.push(`This price covers up to ${offer.upTo} ${offer.counted}. For more, ask us for a quote`);
  if (issues.length) throw new ValidationError(issues);

  const id = crypto.randomUUID();
  const token = randomToken();
  const page = await openPaymentPage({ id, offer, amountCents: offer.priceCents, company, email }, baseUrl, token);
  await withSystem(async (tx) => {
    await tx.delete(orders).where(and(eq(orders.status, "open"), lt(orders.createdAt, new Date(now.getTime() - UNPAID_TTL_MS))));
    await tx.insert(orders).values({ id, tokenHash: sha256(token), offer: offer.slug, amountCents: offer.priceCents, company, contactName, email, headcount, checkoutId: page.checkoutId, createdAt: now });
  });
  return { token, url: page.url };
}

async function byToken(tx: Tx, token: string): Promise<Row> {
  const [row] = await tx.select().from(orders).where(eq(orders.tokenHash, sha256(token)));
  if (!row) throw new NotFoundError("Order not found");
  return row;
}

/** Marks an open order paid. A second report of the same payment changes nothing. */
async function markPaid(tx: Tx, id: string, checkoutId: string | undefined, now: Date): Promise<void> {
  await tx
    .update(orders)
    .set({ status: "paid", paidAt: now, ...(checkoutId ? { checkoutId } : {}) })
    .where(and(eq(orders.id, id), eq(orders.status, "open")));
}

/**
 * The order behind a token. While it is unpaid, Easier Pay is asked whether a payment has arrived,
 * so the buyer sees the result even if the forwarded event is late or was missed.
 */
export async function confirmOrder(token: string, now = new Date()): Promise<OrderView> {
  const row = await withSystem((tx) => byToken(tx, token));
  const client = getDeps().pay;
  if (row.status === "paid" || !client) return view(row);
  let status;
  try {
    status = await client.status({ reference: row.id });
  } catch (err) {
    if (!(err instanceof PayError)) throw err;
    // Not found means no payment page is known for the order; anything else is logged and the page shows the order as it stands.
    if (err.status !== 404) console.error(`[orders] status of order ${row.id} failed: ${err.status} ${err.code}`);
    return view(row);
  }
  if (status.status !== "paid" || status.amountCents !== row.amountCents) return view(row);
  return withSystem(async (tx) => {
    await markPaid(tx, row.id, status.checkoutId, now);
    return view(await byToken(tx, token));
  });
}

/** A new payment page for an order the buyer left unpaid. Returns nothing when it has been paid meanwhile. */
export async function resumeOrder(token: string, baseUrl: string): Promise<{ url: string } | undefined> {
  const order = await confirmOrder(token);
  if (order.status === "paid") return undefined;
  const page = await openPaymentPage(order, baseUrl, token);
  await withSystem((tx) => tx.update(orders).set({ checkoutId: page.checkoutId }).where(and(eq(orders.id, order.id), eq(orders.status, "open"))));
  return { url: page.url };
}

export type EventOutcome = { paid: string } | { ignored: string };

/**
 * Handles an event Easier Pay forwarded. Throws PayError when the signature does not verify.
 * Anything that is not a completed payment of a known order, for the order's own amount, is ignored.
 */
export async function recordPayEvent(rawBody: string, signature: string | null | undefined, now = new Date()): Promise<EventOutcome> {
  const event = pay().verify(rawBody, signature, now.getTime());
  const paid = paidCheckout(event);
  if (!paid) return { ignored: "not a completed payment" };
  return withSystem(async (tx) => {
    const match = paid.reference && UUID.test(paid.reference) ? or(eq(orders.id, paid.reference), eq(orders.checkoutId, paid.checkoutId)) : eq(orders.checkoutId, paid.checkoutId);
    const [row] = await tx.select().from(orders).where(match).for("update");
    if (!row) return { ignored: "unknown order" };
    if (paid.amountCents !== undefined && paid.amountCents !== row.amountCents) {
      console.error(`[orders] event ${event.id} reports ${paid.amountCents} cents for order ${row.id}, which costs ${row.amountCents}`);
      return { ignored: "amount does not match the order" };
    }
    await markPaid(tx, row.id, paid.checkoutId, now);
    return { paid: row.id };
  });
}

/** Every order, newest first, for admins. */
export async function listOrders(actor: Actor): Promise<OrderView[]> {
  if (actor.role !== "admin") throw new ForbiddenError("Only admins see orders");
  const rows = await withSystem((tx) => tx.select().from(orders).orderBy(desc(orders.createdAt)));
  return rows.flatMap((r) => (getOffer(r.offer) ? [view(r)] : []));
}
