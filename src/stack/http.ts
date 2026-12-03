import { withSystem } from "@/core/db/client";
import { ForbiddenError, NotFoundError, ValidationError } from "@/core/services/context";
import { publicBaseUrl } from "@/core/launch";
import { createBroadcast, getBatch, handleInboundText, listTemplates, putTemplate, send, suppress, unsuppress } from "./comms";
import { getDatabase, provisionDatabase } from "./data";
import { NotConfiguredError, ProviderError, stackDeps } from "./deps";
import { createCheckout, getCheckout, handleStripeWebhook, publicCheckout } from "./pay";
import { authenticate, monthUsage, type Project } from "./projects";
import { commsMode, dataConfigured, payConfigured, verifyTwilioSignature } from "./providers";

/**
 * The Easier Stack API, version 1, under /api/stack/v1. An app sends its project key as
 * `Authorization: Bearer esk_...`. Bodies and replies are JSON; an error is { error, issues? }.
 *
 *   GET    project                     what is set up, and this month's usage against the cap
 *   PUT    comms/templates/{name}      register wording for a person to approve once
 *   GET    comms/templates
 *   POST   comms/send                  one message; goes at once with an approved template
 *   POST   comms/broadcasts            one message to many; waits for approval
 *   GET    comms/messages/{id}         status and counts for a send or broadcast
 *   POST   comms/suppressions          record an opt-out; DELETE removes it
 *   POST   pay/checkouts               create a payment page
 *   GET    pay/checkouts/{id}          current state (by id or the app's reference)
 *   GET    data/database               the project's Postgres connection string; POST creates it
 *
 * Vendor callbacks (no key; each is checked against the vendor's signature):
 *   POST   pay/stripe/webhook
 *   POST   comms/twilio/inbound
 */

export const STACK_API_PREFIX = "/api/stack/v1/";
const MAX_BODY_BYTES = 2_000_000;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
const fail = (status: number, error: string, issues?: string[]) => json(issues ? { error, issues } : { error }, status);

async function readText(req: Request): Promise<string> {
  const text = await req.text();
  if (Buffer.byteLength(text) > MAX_BODY_BYTES) throw new ValidationError(["The request body is too large."]);
  return text;
}

async function readJson(req: Request): Promise<Record<string, unknown>> {
  const text = await readText(req);
  try {
    const v = JSON.parse(text || "{}");
    if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch {
    // fall through
  }
  throw new ValidationError(["The request body must be a JSON object."]);
}

function safeDecode(v: string): string {
  try {
    return decodeURIComponent(v);
  } catch {
    throw new ValidationError(["The address is not valid."]);
  }
}

type Handler = (project: Project, req: Request, arg: string) => Promise<Response>;

const routes: { method: string; pattern: RegExp; handler: Handler }[] = [
  {
    method: "GET",
    pattern: /^project$/,
    handler: async (project) => {
      const usage = await withSystem((tx) => monthUsage(tx, project.id, stackDeps().now()));
      return json({
        name: project.name,
        slug: project.slug,
        monthlyCapCents: project.monthlyCapCents,
        usage,
        comms: { texting: project.smsFrom ? commsMode("sms") : "off", email: project.emailFrom ? commsMode("email") : "off" },
        pay: { ready: payConfigured(), ownStripeAccount: !!project.stripeAccount, webhook: !!project.webhookUrl },
        data: { ready: dataConfigured(), database: !!(await getDatabase(project)) },
      });
    },
  },
  {
    method: "PUT",
    pattern: /^comms\/templates\/([^/]+)$/,
    handler: async (project, req, name) => {
      const b = await readJson(req);
      const t = await putTemplate(project, name, { channel: b.channel as "sms" | "email", subject: typeof b.subject === "string" ? b.subject : undefined, body: String(b.body ?? "") });
      return json({ name: t.name, channel: t.channel, status: t.status });
    },
  },
  { method: "GET", pattern: /^comms\/templates$/, handler: async (project) => json({ templates: await listTemplates(project) }) },
  {
    method: "POST",
    pattern: /^comms\/send$/,
    handler: async (project, req) => {
      const b = await readJson(req);
      const vars = b.vars && typeof b.vars === "object" ? Object.fromEntries(Object.entries(b.vars as Record<string, unknown>).map(([k, v]) => [k, String(v)])) : undefined;
      const result = await send(project, {
        channel: b.channel as "sms" | "email",
        to: String(b.to ?? ""),
        template: typeof b.template === "string" ? b.template : undefined,
        vars,
        subject: typeof b.subject === "string" ? b.subject : undefined,
        body: typeof b.body === "string" ? b.body : undefined,
        idempotencyKey: typeof b.idempotencyKey === "string" ? b.idempotencyKey : undefined,
      });
      return json(result, result.status === "pending" ? 202 : 200);
    },
  },
  {
    method: "POST",
    pattern: /^comms\/broadcasts$/,
    handler: async (project, req) => {
      const b = await readJson(req);
      const result = await createBroadcast(project, {
        channel: b.channel as "sms" | "email",
        label: String(b.label ?? ""),
        subject: typeof b.subject === "string" ? b.subject : undefined,
        body: String(b.body ?? ""),
        recipients: Array.isArray(b.recipients) ? (b.recipients as { to: string; vars?: Record<string, string> }[]) : [],
        idempotencyKey: typeof b.idempotencyKey === "string" ? b.idempotencyKey : undefined,
      });
      return json(result, 202);
    },
  },
  { method: "GET", pattern: /^comms\/messages\/([0-9a-f-]{36})$/, handler: async (project, _req, id) => json(await getBatch(project, id)) },
  {
    method: "POST",
    pattern: /^comms\/suppressions$/,
    handler: async (project, req) => {
      const b = await readJson(req);
      await suppress(project.id, b.channel as "sms" | "email", String(b.address ?? ""), typeof b.reason === "string" ? b.reason : "app request");
      return json({ ok: true });
    },
  },
  {
    method: "DELETE",
    pattern: /^comms\/suppressions$/,
    handler: async (project, req) => {
      const b = await readJson(req);
      await unsuppress(project.id, b.channel as "sms" | "email", String(b.address ?? ""));
      return json({ ok: true });
    },
  },
  { method: "POST", pattern: /^pay\/checkouts$/, handler: async (project, req) => json(publicCheckout(await createCheckout(project, await readJson(req))), 201) },
  { method: "GET", pattern: /^pay\/checkouts\/([^/]{1,200})$/, handler: async (project, _req, id) => json(publicCheckout(await getCheckout(project, safeDecode(id)))) },
  {
    method: "GET",
    pattern: /^data\/database$/,
    handler: async (project) => {
      const db = await getDatabase(project);
      return db ? json(db) : fail(404, "This project has no database yet. POST to create it.");
    },
  },
  {
    method: "POST",
    pattern: /^data\/database$/,
    handler: async (project) => {
      const db = await provisionDatabase(project);
      return json({ connectionString: db.connectionString }, db.created ? 201 : 200);
    },
  },
];

async function vendorCallback(path: string, req: Request): Promise<Response | undefined> {
  if (req.method !== "POST") return undefined;
  if (path === "pay/stripe/webhook") {
    const ok = await handleStripeWebhook(await readText(req), req.headers.get("stripe-signature"));
    return ok ? json({ received: true }) : fail(400, "Signature check failed.");
  }
  if (path === "comms/twilio/inbound") {
    const params = Object.fromEntries(new URLSearchParams(await readText(req)));
    const base = publicBaseUrl(stackDeps().env) ?? new URL(req.url).origin;
    if (!verifyTwilioSignature(`${base}${STACK_API_PREFIX}${path}`, params, req.headers.get("x-twilio-signature"))) return fail(403, "Signature check failed.");
    await handleInboundText(params);
    // An empty reply: the carrier already answers STOP and START itself.
    return new Response("<Response/>", { headers: { "Content-Type": "text/xml" } });
  }
  return undefined;
}

export async function handleStackRequest(req: Request): Promise<Response> {
  const { pathname } = new URL(req.url);
  if (!pathname.startsWith(STACK_API_PREFIX)) return fail(404, "Not found.");
  const path = pathname.slice(STACK_API_PREFIX.length).replace(/\/+$/, "");
  try {
    const callback = await vendorCallback(path, req);
    if (callback) return callback;
    const project = await authenticate(req.headers.get("authorization"));
    if (!project) return fail(401, "Send the project key as Authorization: Bearer esk_...");
    for (const r of routes) {
      const m = r.method === req.method ? r.pattern.exec(path) : null;
      if (m) return await r.handler(project, req, m[1] ?? "");
    }
    return fail(routes.some((r) => r.pattern.test(path)) ? 405 : 404, "No such endpoint.");
  } catch (err) {
    if (err instanceof ValidationError) return fail(400, err.issues[0] ?? "Invalid request.", err.issues);
    if (err instanceof NotFoundError) return fail(404, err.message);
    if (err instanceof ForbiddenError) return fail(403, "Not allowed.");
    if (err instanceof NotConfiguredError) return fail(503, err.message);
    if (err instanceof ProviderError) return fail(502, err.message);
    console.error("[stack] request failed", err);
    return fail(500, "Something went wrong on our side.");
  }
}
