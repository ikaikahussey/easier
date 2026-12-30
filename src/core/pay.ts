import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Easier Pay, the payments product of the Easier Stack service (the `mezz` repository). The site
 * asks it for a payment page and is told when the payment arrives; the site holds no Stripe key
 * and never sees a card. This mirrors `@easier/sdk/pay`, which is not published as a package.
 *
 * Easier Pay writes three values to the host: EASIER_URL, EASIER_TOKEN and EASIER_WEBHOOK_SECRET.
 */
export type Fetch = typeof fetch;

export class PayError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface CheckoutRequest {
  amountCents: number;
  description: string;
  successUrl: string;
  cancelUrl: string;
  /** The site's own ID for the purchase. It comes back on the paid event and answers `status`. */
  reference: string;
  customerEmail?: string;
}

export interface CheckoutStatus {
  checkoutId: string;
  reference: string | null;
  status: "open" | "paid";
  amountCents: number;
}

/** An event Easier Pay forwarded. `data` is the payment processor's own event. */
export interface PayEvent {
  id: string;
  source: string;
  type: string;
  created: string;
  data: unknown;
}

export interface Pay {
  /** A payment page for one purchase. */
  checkout(req: CheckoutRequest): Promise<{ checkoutId: string; url: string }>;
  /** Whether any payment page opened for this reference has been paid. */
  status(query: { reference: string }): Promise<CheckoutStatus>;
  /** Checks the signature on a forwarded event and returns it. Throws PayError when it does not verify. */
  verify(rawBody: string, signature: string | null | undefined, nowMs?: number): PayEvent;
}

const TIMEOUT_MS = 15_000;
/** How old a signed event may be. The same window `@easier/sdk` allows. */
const TOLERANCE_SEC = 300;

type Env = Record<string, string | undefined>;

/** The client for this deployment, or undefined when Easier Pay is not connected. */
export function payFromEnv(env: Env = process.env, f: Fetch = fetch): Pay | undefined {
  const url = env.EASIER_URL?.trim().replace(/\/+$/, "");
  const token = env.EASIER_TOKEN?.trim();
  const secret = env.EASIER_WEBHOOK_SECRET?.trim();
  if (!url || !token || !secret) return undefined;

  const call = async <T,>(op: string, body: unknown): Promise<T> => {
    let res: Response;
    try {
      res = await f(`${url}/pay/v1/${op}`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      throw new PayError(502, "unreachable", `Easier Pay did not answer: ${(err as Error).message}`);
    }
    const json = (await res.json().catch(() => ({}))) as { error?: { code?: string; message?: string }; status?: string };
    // 202 means an agent token's request is waiting for a person. A site token is never held, so treat it as a failure.
    if (res.status === 202) throw new PayError(502, json.status ?? "pending_approval", "Easier Pay held the request for approval");
    if (!res.ok) throw new PayError(res.status, json.error?.code ?? "error", json.error?.message ?? res.statusText);
    return json as T;
  };

  return {
    async checkout(req) {
      const r = await call<{ checkoutId?: unknown; url?: unknown }>("checkout", req);
      if (typeof r.checkoutId !== "string" || typeof r.url !== "string") throw new PayError(502, "bad_reply", "Easier Pay returned no payment page");
      return { checkoutId: r.checkoutId, url: r.url };
    },
    status: (query) => call<CheckoutStatus>("status", query),
    verify: (rawBody, signature, nowMs) => verifyEvent(rawBody, signature, secret, nowMs),
  };
}

/** The signature Easier Pay puts in `x-easier-signature`: `t=<unix seconds>,v1=<hex HMAC-SHA256 of "t.body">`. */
export function signEvent(rawBody: string, secret: string, t = Math.floor(Date.now() / 1000)): string {
  return `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${rawBody}`).digest("hex")}`;
}

export function verifyEvent(rawBody: string, signature: string | null | undefined, secret: string, nowMs = Date.now()): PayEvent {
  const bad = () => new PayError(400, "invalid_signature", "The event's signature did not verify");
  const parts = String(signature ?? "")
    .split(",")
    .map((p) => p.trim().split("="));
  const t = parts.find(([k]) => k === "t")?.[1];
  if (!t || !/^\d+$/.test(t) || Math.abs(nowMs / 1000 - Number(t)) > TOLERANCE_SEC) throw bad();
  const expected = Buffer.from(createHmac("sha256", secret).update(`${t}.${rawBody}`).digest("hex"));
  const matches = parts
    .filter(([k]) => k === "v1")
    .some(([, v]) => {
      const given = Buffer.from(v ?? "");
      return given.length === expected.length && timingSafeEqual(given, expected);
    });
  if (!matches) throw bad();
  let event: unknown;
  try {
    event = JSON.parse(rawBody);
  } catch {
    throw new PayError(400, "invalid_json", "The event is not JSON");
  }
  if (!event || typeof event !== "object" || typeof (event as PayEvent).type !== "string") throw new PayError(400, "invalid_json", "The event has no type");
  return event as PayEvent;
}

export interface PaidCheckout {
  checkoutId: string;
  /** The reference given at checkout, when the processor carried it back. */
  reference?: string;
  /** What the customer paid, when the event states it. */
  amountCents?: number;
}

/**
 * The payment an event reports, or undefined when the event is not a completed payment.
 * Cards arrive as `checkout.session.completed` with `payment_status: "paid"`; bank debits and
 * similar confirm later as `checkout.session.async_payment_succeeded`.
 */
export function paidCheckout(event: PayEvent): PaidCheckout | undefined {
  if (event.source !== "pay") return undefined;
  const obj = (event.data as { data?: { object?: Record<string, unknown> } } | null)?.data?.object;
  if (!obj || typeof obj.id !== "string") return undefined;
  const paid = (event.type === "checkout.session.completed" && obj.payment_status === "paid") || event.type === "checkout.session.async_payment_succeeded";
  if (!paid) return undefined;
  const reference = (obj.metadata as Record<string, unknown> | undefined)?.reference;
  return {
    checkoutId: obj.id,
    ...(typeof reference === "string" ? { reference } : {}),
    ...(typeof obj.amount_total === "number" ? { amountCents: obj.amount_total } : {}),
  };
}

/**
 * A payment page address the site may send a customer to: https, or plain http on this machine
 * (local development and the end-to-end test). Anything else is refused.
 */
export function paymentPageUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new PayError(502, "bad_reply", "Easier Pay returned an address that is not a URL");
  }
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) throw new PayError(502, "bad_reply", "Easier Pay returned an address that is not https");
  return u.toString();
}
