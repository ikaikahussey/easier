import { createHmac, timingSafeEqual } from "node:crypto";
import { NotConfiguredError, ProviderError, stackDeps } from "./deps";
import type { Channel } from "./text";

/**
 * The vendors behind Easier Stack, called over plain HTTPS: Twilio (texting), Resend (email),
 * Stripe (payments), Neon (databases). Each holds one Stack account; projects never see the keys.
 */

const has = (v: string | undefined): v is string => !!v?.trim();

const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

// ── Comms ────────────────────────────────────────────────────────────────────

/** "live" sends through the vendor; "log" prints to the server log (development and testing); "off" refuses. */
export function commsMode(channel: Channel): "live" | "log" | "off" {
  const { env } = stackDeps();
  if (env.COMMS_TRANSPORT === "log") return "log";
  const ready = channel === "sms" ? has(env.TWILIO_ACCOUNT_SID) && has(env.TWILIO_AUTH_TOKEN) : has(env.RESEND_API_KEY);
  if (ready) return "live";
  return env.NODE_ENV === "production" ? "off" : "log";
}

export async function sendSms(m: { from: string; to: string; body: string }): Promise<string> {
  const { env, fetch } = stackDeps();
  const mode = commsMode("sms");
  if (mode === "off") throw new NotConfiguredError("Texting is not set up: TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN are missing.");
  if (mode === "log") {
    console.info(`[stack] text ${m.from} -> ${m.to}: ${m.body}`);
    return "log";
  }
  const sid = env.TWILIO_ACCOUNT_SID!.trim();
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${sid}:${env.TWILIO_AUTH_TOKEN!.trim()}`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ From: m.from, To: m.to, Body: m.body }).toString(),
  });
  const data = (await res.json().catch(() => ({}))) as { sid?: string; message?: string; code?: number };
  if (!res.ok || !data.sid) throw new ProviderError(`The carrier refused the text (${res.status}${data.code ? `, code ${data.code}` : ""}): ${data.message ?? "no detail"}`);
  return data.sid;
}

export async function sendEmail(m: { from: string; to: string; subject: string; text: string; headers?: Record<string, string> }): Promise<string> {
  const { env, fetch } = stackDeps();
  const mode = commsMode("email");
  if (mode === "off") throw new NotConfiguredError("Email is not set up: RESEND_API_KEY is missing.");
  if (mode === "log") {
    console.info(`[stack] email ${m.from} -> ${m.to}: ${m.subject}\n${m.text}`);
    return "log";
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY!.trim()}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: m.from, to: m.to, subject: m.subject, text: m.text, headers: m.headers }),
  });
  const data = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
  if (!res.ok || !data.id) throw new ProviderError(`The email sender refused the message (${res.status}): ${data.message ?? "no detail"}`);
  return data.id;
}

/**
 * Twilio signs a webhook as base64(HMAC-SHA1(auth token, url + each POST parameter's name and value,
 * sorted by name)). `url` must be the exact address configured on the number.
 */
export function verifyTwilioSignature(url: string, params: Record<string, string>, header: string | null): boolean {
  const token = stackDeps().env.TWILIO_AUTH_TOKEN;
  if (!has(token) || !header) return false;
  const data = Object.keys(params)
    .sort()
    .reduce((acc, k) => acc + k + params[k], url);
  return safeEqual(createHmac("sha1", token.trim()).update(data).digest("base64"), header);
}

// ── Pay ──────────────────────────────────────────────────────────────────────

export const STRIPE_VERSION = "2026-11-18.endive";

export const payConfigured = () => has(stackDeps().env.STRIPE_SECRET_KEY);

/** Flattens nested params into Stripe's form encoding: { a: { b: [1] } } -> a[b][0]=1. */
export function stripeForm(params: Record<string, unknown>): string {
  const out = new URLSearchParams();
  const walk = (prefix: string, value: unknown) => {
    if (value === undefined || value === null) return;
    if (Array.isArray(value)) value.forEach((v, i) => walk(`${prefix}[${i}]`, v));
    else if (typeof value === "object") for (const [k, v] of Object.entries(value)) walk(`${prefix}[${k}]`, v);
    else out.append(prefix, String(value));
  };
  for (const [k, v] of Object.entries(params)) walk(k, v);
  return out.toString();
}

export async function stripeRequest<T>(
  method: "GET" | "POST",
  path: string,
  params?: Record<string, unknown>,
  opts: { account?: string | null; idempotencyKey?: string } = {},
): Promise<T> {
  const { env, fetch } = stackDeps();
  if (!has(env.STRIPE_SECRET_KEY)) throw new NotConfiguredError("Payments are not set up: STRIPE_SECRET_KEY is missing.");
  const headers: Record<string, string> = { Authorization: `Bearer ${env.STRIPE_SECRET_KEY.trim()}`, "Stripe-Version": STRIPE_VERSION };
  if (opts.account) headers["Stripe-Account"] = opts.account;
  if (opts.idempotencyKey) headers["Idempotency-Key"] = opts.idempotencyKey;
  if (method === "POST") headers["Content-Type"] = "application/x-www-form-urlencoded";
  const res = await fetch(`https://api.stripe.com${path}`, { method, headers, body: method === "POST" ? stripeForm(params ?? {}) : undefined });
  const data = (await res.json().catch(() => ({}))) as T & { error?: { message?: string } };
  if (!res.ok) throw new ProviderError(`Stripe refused the request (${res.status}): ${data.error?.message ?? "no detail"}`);
  return data;
}

/** Stripe-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>. Rejects events older than five minutes. */
export function verifyStripeSignature(rawBody: string, header: string | null): boolean {
  const { env, now } = stackDeps();
  const secret = env.STRIPE_WEBHOOK_SECRET;
  if (!has(secret) || !header) return false;
  const parts = header.split(",").map((p) => p.trim().split("="));
  const t = parts.find(([k]) => k === "t")?.[1];
  const sigs = parts.filter(([k]) => k === "v1").map(([, v]) => v ?? "");
  if (!t || !/^\d+$/.test(t) || !sigs.length) return false;
  if (Math.abs(now().getTime() / 1000 - Number(t)) > 300) return false;
  const expected = createHmac("sha256", secret.trim()).update(`${t}.${rawBody}`).digest("hex");
  return sigs.some((s) => safeEqual(s, expected));
}

// ── Data ─────────────────────────────────────────────────────────────────────

export const dataConfigured = () => has(stackDeps().env.NEON_API_KEY);

/** Creates one Neon project (its own Postgres, walled off from every other project) and returns its connection string. */
export async function neonCreateProject(name: string): Promise<{ id: string; uri: string }> {
  const { env, fetch } = stackDeps();
  if (!has(env.NEON_API_KEY)) throw new NotConfiguredError("Databases are not set up: NEON_API_KEY is missing.");
  const project: Record<string, unknown> = { name, region_id: env.NEON_REGION?.trim() || "aws-us-west-2" };
  if (has(env.NEON_ORG_ID)) project.org_id = env.NEON_ORG_ID.trim();
  const res = await fetch("https://console.neon.tech/api/v2/projects", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.NEON_API_KEY.trim()}`, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ project }),
  });
  const data = (await res.json().catch(() => ({}))) as { project?: { id?: string }; connection_uris?: { connection_uri?: string }[]; message?: string };
  const uri = data.connection_uris?.[0]?.connection_uri;
  if (!res.ok || !data.project?.id || !uri) throw new ProviderError(`The database could not be created (${res.status}): ${data.message ?? "no detail"}`);
  return { id: data.project.id, uri };
}
