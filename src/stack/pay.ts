import { and, desc, eq, gte, isNotNull, isNull, ne, or } from "drizzle-orm";
import { z } from "zod";
import { withSystem } from "@/core/db/client";
import { stackCheckouts, stackProjects, stackUsage } from "@/core/db/schema";
import { NotFoundError, ValidationError, type Actor } from "@/core/services/context";
import { stackDeps } from "./deps";
import { isUuid, requireStackAdmin, type Project } from "./projects";
import { stripeRequest, verifyStripeSignature } from "./providers";
import { payFeeMicros } from "./text";

/**
 * Easier Pay. A checkout is a Stripe-hosted payment page for one purchase. Charges run on the
 * Stack Stripe account, or on the project's own account when it has connected one. The app learns
 * the outcome two ways: a POST to its webhook address, and by fetching the checkout, which always
 * asks Stripe first. The fetch is the authority; the POST is only a prompt to fetch.
 */

export type Checkout = typeof stackCheckouts.$inferSelect;

const httpsUrl = z.string().max(2000).refine((v) => {
  try {
    const u = new URL(v);
    return u.protocol === "https:" || (u.protocol === "http:" && u.hostname === "localhost");
  } catch {
    return false;
  }
}, "must be an https address");

const checkoutInput = z.object({
  reference: z.string().min(1).max(200),
  lineItems: z
    .array(z.object({ name: z.string().min(1).max(120), amountCents: z.number().int().min(0).max(10_000_000), quantity: z.number().int().min(1).max(999) }))
    .min(1)
    .max(50),
  discountCents: z.number().int().min(0).optional(),
  discountName: z.string().min(1).max(40).optional(),
  successUrl: httpsUrl,
  cancelUrl: httpsUrl,
  customerEmail: z.email().max(254).optional(),
  /** Stripe allows 30 minutes to 24 hours. */
  expiresInMinutes: z.number().int().min(30).max(1440).optional(),
  metadata: z.record(z.string().max(40), z.string().max(500)).optional(),
});
export type CheckoutInput = z.infer<typeof checkoutInput>;

interface StripeSession {
  id: string;
  url?: string | null;
  status?: "open" | "complete" | "expired" | null;
  payment_status?: "paid" | "unpaid" | "no_payment_required" | null;
  amount_total?: number | null;
}

export const publicCheckout = (c: Checkout) => ({
  id: c.id,
  reference: c.reference,
  status: c.status,
  amountCents: c.amountCents,
  currency: c.currency,
  url: c.status === "open" ? c.url : null,
  metadata: c.metadata,
  expiresAt: c.expiresAt.toISOString(),
  paidAt: c.paidAt?.toISOString() ?? null,
});

/** Creates the payment page. Calling again with the same reference returns the same open checkout. */
export async function createCheckout(project: Project, raw: unknown): Promise<Checkout> {
  const parsed = checkoutInput.safeParse(raw);
  if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`));
  const input = parsed.data;
  const subtotal = input.lineItems.reduce((t, l) => t + l.amountCents * l.quantity, 0);
  const discount = input.discountCents ?? 0;
  const amount = subtotal - discount;
  if (amount < 50) throw new ValidationError(["The total after discounts must be at least $0.50."]);
  const now = stackDeps().now();
  const expiresAt = new Date(now.getTime() + (input.expiresInMinutes ?? 30) * 60_000 + 60_000);

  const row = await withSystem(async (tx) => {
    const [existing] = await tx
      .select()
      .from(stackCheckouts)
      .where(and(eq(stackCheckouts.projectId, project.id), eq(stackCheckouts.reference, input.reference)))
      .for("update");
    if (existing?.status === "paid") return existing;
    if (existing?.status === "open" && existing.url && existing.expiresAt > now) return existing;
    const values = { amountCents: amount, status: "open" as const, stripeSessionId: null, url: null, metadata: input.metadata ?? {}, expiresAt, paidAt: null, notifiedAt: null };
    const [fresh] = existing
      ? await tx.update(stackCheckouts).set(values).where(eq(stackCheckouts.id, existing.id)).returning()
      : await tx
          .insert(stackCheckouts)
          .values({ projectId: project.id, reference: input.reference, createdAt: now, ...values })
          .returning();
    return fresh!;
  });
  if (row.status === "paid" || row.url) return row;

  const account = project.stripeAccount;
  const attempt = `${row.id}:${row.expiresAt.getTime()}`;
  let coupon: string | undefined;
  if (discount > 0) {
    const c = await stripeRequest<{ id: string }>(
      "POST",
      "/v1/coupons",
      { amount_off: discount, currency: "usd", duration: "once", max_redemptions: 1, name: input.discountName ?? "Discount" },
      { account, idempotencyKey: `coupon:${attempt}` },
    );
    coupon = c.id;
  }
  const session = await stripeRequest<StripeSession>(
    "POST",
    "/v1/checkout/sessions",
    {
      mode: "payment",
      success_url: input.successUrl,
      cancel_url: input.cancelUrl,
      client_reference_id: row.id,
      customer_email: input.customerEmail,
      expires_at: Math.floor(expiresAt.getTime() / 1000),
      line_items: input.lineItems.map((l) => ({ quantity: l.quantity, price_data: { currency: "usd", unit_amount: l.amountCents, product_data: { name: l.name } } })),
      discounts: coupon ? [{ coupon }] : undefined,
      metadata: { easier_project: project.slug, easier_checkout: row.id },
      // On a project's own Stripe account, Stripe moves the Easier Pay fee to the Stack account.
      payment_intent_data: account ? { application_fee_amount: Math.ceil(amount * 0.001) } : undefined,
    },
    { account, idempotencyKey: `session:${attempt}` },
  );
  if (!session.url) throw new ValidationError(["Stripe returned no payment page."]);
  const [saved] = await withSystem((tx) => tx.update(stackCheckouts).set({ stripeSessionId: session.id, url: session.url }).where(eq(stackCheckouts.id, row.id)).returning());
  return saved!;
}

/** Applies what Stripe says about a session. Returns the checkout and whether its status changed. */
async function reconcile(checkout: Checkout, session: StripeSession): Promise<{ checkout: Checkout; changed: boolean }> {
  const next = session.payment_status === "paid" ? "paid" : session.status === "expired" ? "expired" : undefined;
  if (!next || checkout.status === next || checkout.status === "paid") return { checkout, changed: false };
  const now = stackDeps().now();
  const updated = await withSystem(async (tx) => {
    const [row] = await tx
      .update(stackCheckouts)
      .set({ status: next, paidAt: next === "paid" ? now : null, notifiedAt: null })
      .where(and(eq(stackCheckouts.id, checkout.id), ne(stackCheckouts.status, "paid"), ne(stackCheckouts.status, next)))
      .returning();
    if (row && next === "paid")
      await tx
        .insert(stackUsage)
        .values({ projectId: row.projectId, kind: "pay_fee", quantity: 1, costMicros: payFeeMicros(row.amountCents), ref: row.id, createdAt: now });
    return row;
  });
  if (!updated) return { checkout, changed: false };
  await notify(updated);
  return { checkout: updated, changed: true };
}

/** Tells the app to fetch the checkout. A failed delivery is retried by the daily job. */
async function notify(checkout: Checkout): Promise<boolean> {
  const [project] = await withSystem((tx) => tx.select().from(stackProjects).where(eq(stackProjects.id, checkout.projectId)));
  if (!project?.webhookUrl) return false;
  try {
    const res = await stackDeps().fetch(project.webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": "EasierPay/1" },
      body: JSON.stringify({ type: `checkout.${checkout.status}`, id: checkout.id, reference: checkout.reference }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return false;
  } catch {
    return false;
  }
  await withSystem((tx) => tx.update(stackCheckouts).set({ notifiedAt: stackDeps().now() }).where(eq(stackCheckouts.id, checkout.id)));
  return true;
}

/** The checkout by id or by the app's reference. While it is open, Stripe is asked for the current state first. */
export async function getCheckout(project: Project, idOrReference: string): Promise<Checkout> {
  const [row] = await withSystem((tx) =>
    tx
      .select()
      .from(stackCheckouts)
      .where(
        and(
          eq(stackCheckouts.projectId, project.id),
          isUuid(idOrReference) ? or(eq(stackCheckouts.id, idOrReference), eq(stackCheckouts.reference, idOrReference)) : eq(stackCheckouts.reference, idOrReference),
        ),
      ),
  );
  if (!row) throw new NotFoundError("Checkout not found");
  if (row.status !== "open" || !row.stripeSessionId) return row;
  const session = await stripeRequest<StripeSession>("GET", `/v1/checkout/sessions/${encodeURIComponent(row.stripeSessionId)}`, undefined, { account: project.stripeAccount });
  return (await reconcile(row, session)).checkout;
}

/** Stripe's webhook. Returns false when the signature does not verify. */
export async function handleStripeWebhook(rawBody: string, signature: string | null): Promise<boolean> {
  if (!verifyStripeSignature(rawBody, signature)) return false;
  let event: { type?: string; data?: { object?: StripeSession } };
  try {
    event = JSON.parse(rawBody);
  } catch {
    return false;
  }
  const session = event.data?.object;
  const relevant = ["checkout.session.completed", "checkout.session.async_payment_succeeded", "checkout.session.expired"];
  if (!session?.id || !relevant.includes(event.type ?? "")) return true;
  const [row] = await withSystem((tx) => tx.select().from(stackCheckouts).where(eq(stackCheckouts.stripeSessionId, session.id)));
  if (row) await reconcile(row, session);
  return true;
}

/** Re-sends webhook prompts that did not get through in the last three days. */
export async function retryNotifications(): Promise<number> {
  const since = new Date(stackDeps().now().getTime() - 3 * 86_400_000);
  const rows = await withSystem((tx) =>
    tx
      .select({ checkout: stackCheckouts })
      .from(stackCheckouts)
      .innerJoin(stackProjects, eq(stackProjects.id, stackCheckouts.projectId))
      .where(and(ne(stackCheckouts.status, "open"), isNull(stackCheckouts.notifiedAt), isNotNull(stackProjects.webhookUrl), gte(stackCheckouts.createdAt, since)))
      .limit(200),
  );
  let delivered = 0;
  for (const { checkout } of rows) if (await notify(checkout)) delivered += 1;
  return delivered;
}

export async function recentCheckouts(actor: Actor, projectId: string, limit = 10) {
  requireStackAdmin(actor);
  return withSystem((tx) => tx.select().from(stackCheckouts).where(eq(stackCheckouts.projectId, projectId)).orderBy(desc(stackCheckouts.createdAt)).limit(limit));
}
