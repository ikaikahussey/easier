import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/core/db/client";
import * as schema from "@/core/db/schema";
import { ForbiddenError, ValidationError, type Actor } from "@/core/services/context";
import { decideBatch, decideTemplate, expireStale, listPending, releaseHeld, unsubscribeByToken } from "@/stack/comms";
import { configureStack } from "@/stack/deps";
import { handleStackRequest } from "@/stack/http";
import { retryNotifications } from "@/stack/pay";
import { createKey, createProject, listProjects, revokeKey, updateProject, type Project } from "@/stack/projects";
import { stripeForm } from "@/stack/providers";
import { inboundIntent, normalizeEmail, normalizePhone, payFeeMicros, renderTemplate, smsSegments, withStopLine, withinTextingHours } from "@/stack/text";
import { freshDb, makeUser } from "./helpers/db";

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string;
}

const ENV = {
  NODE_ENV: "production",
  APP_URL: "https://easier.company",
  SESSION_SECRET: "s".repeat(40),
  TWILIO_ACCOUNT_SID: "AC123",
  TWILIO_AUTH_TOKEN: "twilio-token",
  RESEND_API_KEY: "re_test",
  STRIPE_SECRET_KEY: "sk_test_x",
  STRIPE_WEBHOOK_SECRET: "whsec_test",
  NEON_API_KEY: "neon-key",
};

/** 10:00 a.m. in Honolulu on a Wednesday. */
const NOON = new Date("2026-12-02T20:00:00Z");

let db: Db;
let admin: Actor;
let client: Actor;
let calls: Call[];
let now: Date;
let env: Record<string, string | undefined>;
/** Overrides for vendor replies, by URL fragment. */
let replies: Record<string, (call: Call) => { status?: number; body: unknown }>;
let stripeSessions: Record<string, { status: string; payment_status: string }>;

function mockFetch(): typeof fetch {
  let n = 0;
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: Call = {
      url: String(input),
      method: init?.method ?? "GET",
      headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>)),
      body: typeof init?.body === "string" ? init.body : "",
    };
    calls.push(call);
    n += 1;
    const custom = Object.entries(replies).find(([frag]) => call.url.includes(frag));
    let reply: { status?: number; body: unknown };
    if (custom) reply = custom[1](call);
    else if (call.url.includes("api.twilio.com")) reply = { status: 201, body: { sid: `SM${n}` } };
    else if (call.url.includes("api.resend.com")) reply = { body: { id: `em_${n}` } };
    else if (call.url.endsWith("/v1/coupons")) reply = { body: { id: `coupon_${n}` } };
    else if (call.url.endsWith("/v1/checkout/sessions")) {
      stripeSessions[`cs_${n}`] = { status: "open", payment_status: "unpaid" };
      reply = { body: { id: `cs_${n}`, url: `https://checkout.stripe.com/c/pay/cs_${n}`, status: "open", payment_status: "unpaid" } };
    } else if (call.url.includes("/v1/checkout/sessions/")) {
      const id = call.url.split("/").pop()!;
      reply = { body: { id, ...stripeSessions[id] } };
    } else if (call.url.includes("console.neon.tech")) reply = { status: 201, body: { project: { id: `neon_${n}` }, connection_uris: [{ connection_uri: `postgresql://u:p@ep-${n}.neon.tech/neondb` }] } };
    else reply = { body: {} };
    return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
}

async function setup(settings: Partial<Parameters<typeof updateProject>[2]> = {}, slug = "cafe") {
  const created = await createProject(admin, { name: "Cafe", slug });
  const project = await updateProject(admin, created.id, {
    smsFrom: "(808) 555-0100",
    emailFrom: "Cafe <orders@cafe.example>",
    postalAddress: "2406 Kalihi Street, Honolulu, HI 96819",
    webhookUrl: "https://cafe.example/api/pay-webhook",
    ...settings,
  });
  const { key, id: keyId } = await createKey(admin, project.id);
  return { project, key, keyId };
}

function api(key: string | undefined, method: string, path: string, body?: unknown) {
  return handleStackRequest(
    new Request(`https://easier.company/api/stack/v1/${path}`, {
      method,
      headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}), "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
}

const sent = (host: string) => calls.filter((c) => c.url.includes(host));
const form = (c: Call) => Object.fromEntries(new URLSearchParams(c.body));
const usage = (project: Project) => db.select().from(schema.stackUsage).where(eq(schema.stackUsage.projectId, project.id));

beforeEach(async () => {
  db = await freshDb();
  admin = await makeUser(db, "admin@easier.company", "admin");
  client = await makeUser(db, "client@example.org", "client");
  calls = [];
  replies = {};
  stripeSessions = {};
  now = NOON;
  env = { ...ENV };
  configureStack({ fetch: mockFetch(), now: () => now, env });
});

describe("comms text rules", () => {
  it("counts segments the way a carrier bills them", () => {
    expect(smsSegments("a".repeat(160))).toBe(1);
    expect(smsSegments("a".repeat(161))).toBe(2);
    expect(smsSegments("a".repeat(306))).toBe(2);
    expect(smsSegments("a".repeat(307))).toBe(3);
    expect(smsSegments("€".repeat(80))).toBe(1); // extension characters cost two septets
    expect(smsSegments("€".repeat(81))).toBe(2);
    expect(smsSegments("Aloha ʻoe " + "a".repeat(60))).toBe(1); // 70 UCS-2 units
    expect(smsSegments("Aloha ʻoe " + "a".repeat(61))).toBe(2);
  });

  it("accepts only US numbers and plausible email addresses", () => {
    expect(normalizePhone("(808) 555-0100")).toBe("+18085550100");
    expect(normalizePhone("1-808-555-0100")).toBe("+18085550100");
    expect(normalizePhone("+44 20 7946 0958")).toBeUndefined();
    expect(normalizePhone("808-155-0100")).toBeUndefined();
    expect(normalizeEmail(" Ada@Example.ORG ")).toBe("ada@example.org");
    expect(normalizeEmail("ada@example")).toBeUndefined();
    expect(normalizeEmail("a@b.org, c@d.org")).toBeUndefined();
  });

  it("fills placeholders, reads opt-out keywords, and keeps texting hours", () => {
    expect(renderTemplate("Hi {{name}}, pickup {{ time }}.", { name: "Ada", time: "4:30" })).toEqual({ text: "Hi Ada, pickup 4:30.", missing: [] });
    expect(renderTemplate("Hi {{name}} {{name}} {{x}}", {}).missing).toEqual(["name", "x"]);
    expect(inboundIntent(" stop. ")).toBe("stop");
    expect(inboundIntent("Unsubscribe")).toBe("stop");
    expect(inboundIntent("START")).toBe("start");
    expect(inboundIntent("please stop texting me")).toBeUndefined();
    expect(withStopLine("Menu is up.")).toBe("Menu is up. Reply STOP to opt out.");
    expect(withStopLine("Menu is up. Reply STOP to opt out.")).toBe("Menu is up. Reply STOP to opt out.");
    expect(withinTextingHours(new Date("2026-12-02T18:00:00Z"), "Pacific/Honolulu")).toBe(true); // 8:00 a.m.
    expect(withinTextingHours(new Date("2026-12-02T17:59:00Z"), "Pacific/Honolulu")).toBe(false); // 7:59 a.m.
    expect(withinTextingHours(new Date("2026-12-03T07:00:00Z"), "Pacific/Honolulu")).toBe(false); // 9:00 p.m.
    expect(payFeeMicros(3500)).toBe(35_000); // 0.1% of $35.00 is 3.5 cents
  });

  it("encodes nested Stripe parameters", () => {
    expect(decodeURIComponent(stripeForm({ a: 1, b: { c: [{ d: "x y" }] }, e: undefined }))).toBe("a=1&b[c][0][d]=x+y");
  });
});

describe("projects and keys", () => {
  it("lets only admins create projects, and checks settings", async () => {
    await expect(createProject(client, { name: "X", slug: "xyz" })).rejects.toThrow(ForbiddenError);
    await expect(listProjects(client)).rejects.toThrow(ForbiddenError);
    await expect(createProject(admin, { name: "X", slug: "No Spaces" })).rejects.toThrow(ValidationError);
    const { project } = await setup();
    await expect(createProject(admin, { name: "Other", slug: "cafe" })).rejects.toThrow("taken");
    expect(project.smsFrom).toBe("+18085550100");
    expect(project.monthlyCapCents).toBe(2500);
    await expect(updateProject(admin, project.id, { webhookUrl: "http://cafe.example/hook" })).rejects.toThrow("https://");
    await expect(updateProject(admin, project.id, { smsFrom: "12345" })).rejects.toThrow("US number");
    await expect(updateProject(admin, project.id, { timeZone: "Hawaii/Kalihi" })).rejects.toThrow("IANA");
    await expect(updateProject(admin, project.id, { stripeAccount: "sk_live_oops" })).rejects.toThrow("acct_");
    await expect(updateProject(admin, project.id, { monthlyCapCents: -1 })).rejects.toThrow("cap");
  });

  it("authenticates by key, stores only the hash, and stops at revocation", async () => {
    const { key, keyId } = await setup();
    expect((await api(undefined, "GET", "project")).status).toBe(401);
    expect((await api("esk_" + "x".repeat(43), "GET", "project")).status).toBe(401);
    const res = await api(key, "GET", "project");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ slug: "cafe", monthlyCapCents: 2500, comms: { texting: "live", email: "live" }, pay: { ready: true, webhook: true }, data: { ready: true, database: false } });
    const stored = await db.select().from(schema.stackKeys);
    expect(JSON.stringify(stored)).not.toContain(key);
    await revokeKey(admin, keyId);
    expect((await api(key, "GET", "project")).status).toBe(401);
  });

  it("answers unknown paths and wrong methods", async () => {
    const { key } = await setup();
    expect((await api(key, "GET", "nope")).status).toBe(404);
    expect((await api(key, "DELETE", "pay/checkouts")).status).toBe(405);
    const bad = await handleStackRequest(new Request("https://easier.company/api/stack/v1/comms/send", { method: "POST", headers: { Authorization: `Bearer ${key}` }, body: "[1]" }));
    expect(bad.status).toBe(400);
  });
});

describe("Easier Comms", () => {
  const confirmation = { channel: "sms", body: "Kalihi Valley Station: order confirmed for {{name}}. Pickup {{when}}." };

  it("holds a message until a person approves its template, then sends at once", async () => {
    const { project, key } = await setup();
    expect(await (await api(key, "PUT", "comms/templates/order-confirmation", confirmation)).json()).toMatchObject({ status: "pending" });

    const first = await api(key, "POST", "comms/send", { channel: "sms", to: "808-555-0111", template: "order-confirmation", vars: { name: "Ada", when: "Thu 4:30 PM" } });
    expect(first.status).toBe(202);
    expect(await first.json()).toMatchObject({ status: "pending" });
    expect(sent("twilio")).toHaveLength(0);

    const pending = await listPending(admin);
    expect(pending.templates.map((t) => t.name)).toEqual(["order-confirmation"]);
    expect(pending.batches[0]!.sample.body).toBe("Kalihi Valley Station: order confirmed for Ada. Pickup Thu 4:30 PM.");
    await expect(decideTemplate(client, pending.templates[0]!.id, true)).rejects.toThrow(ForbiddenError);
    await decideTemplate(admin, pending.templates[0]!.id, true);

    const second = await api(key, "POST", "comms/send", { channel: "sms", to: "808-555-0111", template: "order-confirmation", vars: { name: "Ada", when: "Thu 4:30 PM" } });
    expect(second.status).toBe(200);
    expect(await second.json()).toMatchObject({ status: "sent" });
    expect(sent("twilio")).toHaveLength(1);
    expect(form(sent("twilio")[0]!)).toEqual({ From: "+18085550100", To: "+18085550111", Body: "Kalihi Valley Station: order confirmed for Ada. Pickup Thu 4:30 PM." });
    expect(sent("twilio")[0]!.headers.Authorization).toBe(`Basic ${Buffer.from("AC123:twilio-token").toString("base64")}`);
    expect(await usage(project)).toMatchObject([{ kind: "sms", quantity: 1, costMicros: 15_000 }]);

    // The first message is still waiting; approving it sends it.
    const result = await decideBatch(admin, pending.batches[0]!.id, true);
    expect(result).toMatchObject({ sent: 1 });
    await expect(decideBatch(admin, pending.batches[0]!.id, true)).rejects.toThrow("already approved");
  });

  it("sends a changed template back for approval and rejects missing values", async () => {
    const { key } = await setup();
    await api(key, "PUT", "comms/templates/order-confirmation", confirmation);
    await decideTemplate(admin, (await listPending(admin)).templates[0]!.id, true);
    expect(await (await api(key, "PUT", "comms/templates/order-confirmation", confirmation)).json()).toMatchObject({ status: "approved" });
    expect(await (await api(key, "PUT", "comms/templates/order-confirmation", { ...confirmation, body: "Buy now {{name}} {{when}}" })).json()).toMatchObject({ status: "pending" });
    const missing = await api(key, "POST", "comms/send", { channel: "sms", to: "808-555-0111", template: "order-confirmation", vars: { name: "Ada" } });
    expect(missing.status).toBe(400);
    expect((await missing.json()).error).toContain("when");
    expect((await api(key, "POST", "comms/send", { channel: "sms", to: "808-555-0111", template: "nope" })).status).toBe(404);
    expect((await api(key, "POST", "comms/send", { channel: "sms", to: "not a number", body: "hi" })).status).toBe(400);
  });

  it("does not send the same idempotency key twice", async () => {
    const { key } = await setup();
    await api(key, "PUT", "comms/templates/order-confirmation", confirmation);
    await decideTemplate(admin, (await listPending(admin)).templates[0]!.id, true);
    const body = { channel: "sms", to: "808-555-0111", template: "order-confirmation", vars: { name: "Ada", when: "today" }, idempotencyKey: "order-1" };
    const a = await (await api(key, "POST", "comms/send", body)).json();
    const b = await (await api(key, "POST", "comms/send", body)).json();
    expect(b).toEqual(a);
    expect(sent("twilio")).toHaveLength(1);
  });

  it("makes every broadcast wait, then sends it with an opt-out line, skipping repeats and opt-outs", async () => {
    const { project, key } = await setup();
    await api(key, "POST", "comms/suppressions", { channel: "sms", address: "808-555-0113" });
    const res = await api(key, "POST", "comms/broadcasts", {
      channel: "sms",
      label: "Weekly menu, Dec 7",
      body: "This week: {{dinner}}. Order by 11.",
      recipients: [
        { to: "808-555-0111", vars: { dinner: "shoyu chicken" } },
        { to: "(808) 555-0111", vars: { dinner: "shoyu chicken" } },
        { to: "808-555-0112", vars: { dinner: "kalua pork" } },
        { to: "808-555-0113", vars: { dinner: "chili" } },
        { to: "bad" },
        { to: "808-555-0114" },
      ],
      idempotencyKey: "menu-2026-12-07",
    });
    expect(res.status).toBe(202);
    const created = await res.json();
    expect(created).toMatchObject({ status: "pending", total: 3, skipped: 3, costMicros: 45_000 });
    expect(sent("twilio")).toHaveLength(0);

    const again = await (await api(key, "POST", "comms/broadcasts", { channel: "sms", label: "dup", body: "x", recipients: [{ to: "808-555-0199" }], idempotencyKey: "menu-2026-12-07" })).json();
    expect(again.id).toBe(created.id);

    const [pending] = (await listPending(admin)).batches;
    expect(pending).toMatchObject({ kind: "broadcast", total: 3, label: "Weekly menu, Dec 7" });
    expect(pending!.sample.body).toBe("This week: shoyu chicken. Order by 11. Reply STOP to opt out.");
    expect(await decideBatch(admin, created.id, true)).toEqual({ sent: 2, failed: 0, held: 0, suppressed: 1 });
    expect(sent("twilio").map((c) => form(c).To)).toEqual(["+18085550111", "+18085550112"]);

    const status = await (await api(key, "GET", `comms/messages/${created.id}`)).json();
    expect(status).toMatchObject({ status: "approved", counts: { sent: 2, suppressed: 1 } });
    expect(await usage(project)).toHaveLength(2);
  });

  it("keeps recipients and text sealed at rest", async () => {
    const { key } = await setup();
    await api(key, "POST", "comms/broadcasts", { channel: "sms", label: "Secret", body: "Unmistakable wording", recipients: [{ to: "808-555-0111" }] });
    const rows = JSON.stringify([await db.select().from(schema.stackMessages), await db.select().from(schema.stackBatches)]);
    expect(rows).not.toContain("8085550111");
    expect(rows).not.toContain("Unmistakable");
  });

  it("refuses to start a text broadcast outside 8 a.m. to 9 p.m. project time, and can reject", async () => {
    const { key } = await setup();
    const { id } = await (await api(key, "POST", "comms/broadcasts", { channel: "sms", label: "Late", body: "Hello", recipients: [{ to: "808-555-0111" }] })).json();
    now = new Date("2026-12-03T08:30:00Z"); // 10:30 p.m. in Honolulu
    await expect(decideBatch(admin, id, true)).rejects.toThrow("8 a.m.");
    await expect(decideBatch(client, id, false)).rejects.toThrow(ForbiddenError);
    await decideBatch(admin, id, false);
    expect(sent("twilio")).toHaveLength(0);
    expect(await (await api(key, "GET", `comms/messages/${id}`)).json()).toMatchObject({ status: "rejected", counts: { rejected: 1 } });
  });

  it("stops at the monthly cap and resumes when the cap is raised", async () => {
    const { project, key } = await setup({ monthlyCapCents: 3 }); // 3 cents: two one-segment texts
    const { id } = await (
      await api(key, "POST", "comms/broadcasts", { channel: "sms", label: "Cap", body: "Hello", recipients: ["0111", "0112", "0113"].map((n) => ({ to: `808-555-${n}` })) })
    ).json();
    expect(await decideBatch(admin, id, true)).toEqual({ sent: 2, failed: 0, held: 1, suppressed: 0 });
    const summary = await (await api(key, "GET", "project")).json();
    expect(summary.usage).toMatchObject({ commsMicros: 30_000, textSegments: 2 });
    await updateProject(admin, project.id, { monthlyCapCents: 100 });
    expect(await releaseHeld(admin, project.id)).toMatchObject({ sent: 1, held: 0 });
    expect(sent("twilio")).toHaveLength(3);
  });

  it("records a carrier refusal without charging for it", async () => {
    const { project, key } = await setup();
    replies["api.twilio.com"] = () => ({ status: 400, body: { code: 21610, message: "Attempt to send to unsubscribed recipient" } });
    const { id } = await (await api(key, "POST", "comms/broadcasts", { channel: "sms", label: "Fail", body: "Hello", recipients: [{ to: "808-555-0111" }] })).json();
    expect(await decideBatch(admin, id, true)).toMatchObject({ sent: 0, failed: 1 });
    expect(await usage(project)).toHaveLength(0);
    const [m] = await db.select().from(schema.stackMessages);
    expect(m!.error).toContain("21610");
  });

  it("opts a number out on a signed STOP reply and back in on START", async () => {
    const { key } = await setup();
    const inbound = (body: string, signed = true) => {
      const params: Record<string, string> = { From: "+18085550111", To: "+18085550100", Body: body };
      const url = "https://easier.company/api/stack/v1/comms/twilio/inbound";
      const data = Object.keys(params)
        .sort()
        .reduce((acc, k) => acc + k + params[k], url);
      const sig = createHmac("sha1", signed ? "twilio-token" : "wrong").update(data).digest("base64");
      return handleStackRequest(new Request(url, { method: "POST", headers: { "X-Twilio-Signature": sig, "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(params).toString() }));
    };
    expect((await inbound("STOP", false)).status).toBe(403);
    expect(await db.select().from(schema.stackSuppressions)).toHaveLength(0);
    const ok = await inbound("Stop");
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe("<Response/>");
    expect(await db.select().from(schema.stackSuppressions)).toHaveLength(1);

    const blocked = await (await api(key, "POST", "comms/broadcasts", { channel: "sms", label: "A", body: "Hello", recipients: [{ to: "808-555-0111" }] })).json();
    expect(await decideBatch(admin, blocked.id, true)).toMatchObject({ sent: 0, suppressed: 1 });
    await inbound("START");
    expect(await db.select().from(schema.stackSuppressions)).toHaveLength(0);
  });

  it("puts the mailing address and a working unsubscribe link in every email broadcast", async () => {
    const { project, key } = await setup();
    const noAddress = await setup({ postalAddress: "" }, "other");
    expect((await api(noAddress.key, "POST", "comms/broadcasts", { channel: "email", label: "x", subject: "Hi", body: "Hello", recipients: [{ to: "ada@example.org" }] })).status).toBe(400);

    const { id } = await (
      await api(key, "POST", "comms/broadcasts", { channel: "email", label: "Menu email", subject: "This week at the station", body: "Shoyu chicken Thursday.", recipients: [{ to: "Ada@Example.org" }, { to: "bob@example.org" }] })
    ).json();
    expect(await decideBatch(admin, id, true)).toMatchObject({ sent: 2 });
    const mail = JSON.parse(sent("resend")[0]!.body);
    expect(mail).toMatchObject({ from: "Cafe <orders@cafe.example>", to: "ada@example.org", subject: "This week at the station" });
    expect(mail.text).toContain("Cafe, 2406 Kalihi Street, Honolulu, HI 96819");
    const link = /Unsubscribe: (\S+)/.exec(mail.text)![1]!;
    expect(link.startsWith("https://easier.company/u/")).toBe(true);
    expect(mail.headers).toEqual({ "List-Unsubscribe": `<${link}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" });
    expect(await usage(project)).toMatchObject([{ kind: "email", costMicros: 600 }, { kind: "email", costMicros: 600 }]);

    expect(await unsubscribeByToken("forged.token")).toBeUndefined();
    expect(await unsubscribeByToken(link.split("/u/")[1]!)).toEqual({ projectName: "Cafe" });
    const next = await (await api(key, "POST", "comms/broadcasts", { channel: "email", label: "Next", subject: "Next week", body: "Kalua pork.", recipients: [{ to: "ada@example.org" }, { to: "bob@example.org" }] })).json();
    expect(await decideBatch(admin, next.id, true)).toMatchObject({ sent: 1, suppressed: 1 });
  });

  it("fails closed in production when the carrier is not configured, and drops approvals nobody answered", async () => {
    const { key } = await setup();
    delete env.TWILIO_AUTH_TOKEN;
    const { id } = await (await api(key, "POST", "comms/broadcasts", { channel: "sms", label: "A", body: "Hello", recipients: [{ to: "808-555-0111" }] })).json();
    expect(await decideBatch(admin, id, true)).toMatchObject({ sent: 0, failed: 1 });
    expect(calls).toHaveLength(0);

    const stale = await (await api(key, "POST", "comms/broadcasts", { channel: "sms", label: "B", body: "Hello", recipients: [{ to: "808-555-0111" }] })).json();
    now = new Date(NOON.getTime() + 73 * 3600_000);
    expect(await expireStale()).toMatchObject({ expired: 1 });
    await expect(decideBatch(admin, stale.id, true)).rejects.toThrow("already expired");
  });

  it("keeps one project's messages out of another's reach", async () => {
    const a = await setup();
    const b = await setup({ smsFrom: "808-555-0200" }, "other");
    const { id } = await (await api(a.key, "POST", "comms/broadcasts", { channel: "sms", label: "A", body: "Hello", recipients: [{ to: "808-555-0111" }] })).json();
    expect((await api(b.key, "GET", `comms/messages/${id}`)).status).toBe(404);
    expect((await api(a.key, "GET", `comms/messages/${id}`)).status).toBe(200);
  });
});

describe("Easier Pay", () => {
  const order = {
    reference: "order-123",
    lineItems: [
      { name: "Shoyu chicken family dinner", amountCents: 3500, quantity: 2 },
      { name: "Chili and rice family dinner", amountCents: 3500, quantity: 1 },
    ],
    discountCents: 500,
    discountName: "Friend referral",
    successUrl: "https://cafe.example/food/thanks.html?o=order-123",
    cancelUrl: "https://cafe.example/food/",
    customerEmail: "ada@example.org",
    expiresInMinutes: 30,
    metadata: { pickup: "2026-12-03 16:30" },
  };
  const stripeEvent = (type: string, object: Record<string, unknown>, secret = "whsec_test", at = now) => {
    const body = JSON.stringify({ type, data: { object } });
    const t = Math.floor(at.getTime() / 1000);
    const v1 = createHmac("sha256", secret).update(`${t}.${body}`).digest("hex");
    return handleStackRequest(new Request("https://easier.company/api/stack/v1/pay/stripe/webhook", { method: "POST", headers: { "Stripe-Signature": `t=${t},v1=${v1}` }, body }));
  };

  it("creates one Stripe payment page per reference", async () => {
    const { key } = await setup();
    const res = await api(key, "POST", "pay/checkouts", order);
    expect(res.status).toBe(201);
    const checkout = await res.json();
    expect(checkout).toMatchObject({ reference: "order-123", status: "open", amountCents: 10_000, url: expect.stringContaining("checkout.stripe.com") });

    const [coupon, session] = sent("api.stripe.com");
    expect(form(coupon!)).toMatchObject({ amount_off: "500", currency: "usd", duration: "once", max_redemptions: "1", name: "Friend referral" });
    expect(session!.headers).toMatchObject({ Authorization: "Bearer sk_test_x", "Stripe-Version": "2026-11-18.endive" });
    expect(session!.headers["Stripe-Account"]).toBeUndefined();
    const f = form(session!);
    expect(f).toMatchObject({
      mode: "payment",
      success_url: order.successUrl,
      cancel_url: order.cancelUrl,
      client_reference_id: checkout.id,
      customer_email: "ada@example.org",
      "line_items[0][quantity]": "2",
      "line_items[0][price_data][unit_amount]": "3500",
      "line_items[0][price_data][product_data][name]": "Shoyu chicken family dinner",
      "line_items[1][quantity]": "1",
      "discounts[0][coupon]": expect.stringContaining("coupon_"),
      "metadata[easier_checkout]": checkout.id,
    });
    expect(Number(f.expires_at)).toBe(Math.floor(now.getTime() / 1000) + 31 * 60);
    expect(f["payment_intent_data[application_fee_amount]"]).toBeUndefined();

    const again = await (await api(key, "POST", "pay/checkouts", order)).json();
    expect(again).toEqual(checkout);
    expect(sent("api.stripe.com")).toHaveLength(2);
  });

  it("checks the request before calling Stripe", async () => {
    const { key } = await setup();
    expect((await api(key, "POST", "pay/checkouts", { ...order, discountCents: 10_480 })).status).toBe(400);
    expect((await api(key, "POST", "pay/checkouts", { ...order, successUrl: "javascript:alert(1)" })).status).toBe(400);
    expect((await api(key, "POST", "pay/checkouts", { ...order, lineItems: [] })).status).toBe(400);
    expect((await api(key, "POST", "pay/checkouts", { ...order, lineItems: [{ name: "x", amountCents: 12.5, quantity: 1 }] })).status).toBe(400);
    expect(calls).toHaveLength(0);
    delete env.STRIPE_SECRET_KEY;
    expect((await api(key, "POST", "pay/checkouts", order)).status).toBe(503);
  });

  it("marks a checkout paid on a signed Stripe event, records the 0.1% fee once, and prompts the app", async () => {
    const { project, key } = await setup();
    const checkout = await (await api(key, "POST", "pay/checkouts", order)).json();
    const sessionId = Object.keys(stripeSessions)[0]!;

    expect((await stripeEvent("checkout.session.completed", { id: sessionId, payment_status: "paid" }, "wrong-secret")).status).toBe(400);
    expect((await stripeEvent("checkout.session.completed", { id: sessionId, payment_status: "paid" }, "whsec_test", new Date(now.getTime() - 10 * 60_000))).status).toBe(400);
    expect((await api(key, "GET", `pay/checkouts/${checkout.id}`).then((r) => r.json())).status).toBe("open");

    stripeSessions[sessionId] = { status: "complete", payment_status: "paid" };
    expect((await stripeEvent("checkout.session.completed", { id: sessionId, status: "complete", payment_status: "paid" })).status).toBe(200);
    expect((await stripeEvent("checkout.session.completed", { id: sessionId, status: "complete", payment_status: "paid" })).status).toBe(200);

    const paid = await (await api(key, "GET", "pay/checkouts/order-123")).json();
    expect(paid).toMatchObject({ status: "paid", url: null, paidAt: now.toISOString() });
    expect(await usage(project)).toMatchObject([{ kind: "pay_fee", costMicros: 100_000 }]);
    const prompts = sent("cafe.example");
    expect(prompts).toHaveLength(1);
    expect(JSON.parse(prompts[0]!.body)).toEqual({ type: "checkout.paid", id: checkout.id, reference: "order-123" });
    expect((await api(key, "GET", "project").then((r) => r.json())).usage).toMatchObject({ payFeeMicros: 100_000, commsMicros: 0 });
  });

  it("learns of a payment from Stripe when the webhook never arrives, and retries a prompt the app missed", async () => {
    const { key } = await setup();
    const checkout = await (await api(key, "POST", "pay/checkouts", order)).json();
    stripeSessions[Object.keys(stripeSessions)[0]!] = { status: "complete", payment_status: "paid" };
    replies["cafe.example"] = () => ({ status: 500, body: {} });
    expect((await api(key, "GET", `pay/checkouts/${checkout.id}`).then((r) => r.json())).status).toBe("paid");
    expect(sent("cafe.example")).toHaveLength(1);
    delete replies["cafe.example"];
    expect(await retryNotifications()).toBe(1);
    expect(await retryNotifications()).toBe(0);
  });

  it("expires a checkout and issues a fresh page for the same reference", async () => {
    const { key } = await setup();
    const first = await (await api(key, "POST", "pay/checkouts", order)).json();
    const sessionId = Object.keys(stripeSessions)[0]!;
    await stripeEvent("checkout.session.expired", { id: sessionId, status: "expired", payment_status: "unpaid" });
    expect((await api(key, "GET", "pay/checkouts/order-123").then((r) => r.json())).status).toBe("expired");
    const second = await (await api(key, "POST", "pay/checkouts", order)).json();
    expect(second).toMatchObject({ id: first.id, status: "open" });
    expect(second.url).not.toBe(first.url);
  });

  it("charges on the project's own Stripe account with the fee attached, and walls off other projects", async () => {
    const own = await setup({ stripeAccount: "acct_1ABCDEFGH" });
    const other = await setup({}, "other");
    const checkout = await (await api(own.key, "POST", "pay/checkouts", { ...order, discountCents: 0 })).json();
    const session = sent("checkout/sessions")[0]!;
    expect(session.headers["Stripe-Account"]).toBe("acct_1ABCDEFGH");
    expect(form(session)["payment_intent_data[application_fee_amount]"]).toBe("11"); // 0.1% of $105.00, rounded up
    expect((await api(other.key, "GET", `pay/checkouts/${checkout.id}`)).status).toBe(404);
    expect((await api(other.key, "GET", "pay/checkouts/order-123")).status).toBe(404);
  });
});

describe("Easier Data", () => {
  it("creates one database per project and returns the same connection string after", async () => {
    const { key } = await setup();
    expect((await api(key, "GET", "data/database")).status).toBe(404);
    const made = await api(key, "POST", "data/database");
    expect(made.status).toBe(201);
    const { connectionString } = await made.json();
    expect(connectionString).toMatch(/^postgresql:\/\/u:p@ep-\d+\.neon\.tech\/neondb$/);
    const [call] = sent("neon.tech");
    expect(call!.headers.Authorization).toBe("Bearer neon-key");
    expect(JSON.parse(call!.body)).toEqual({ project: { name: "stack-cafe", region_id: "aws-us-west-2" } });

    const again = await api(key, "POST", "data/database");
    expect(again.status).toBe(200);
    expect((await again.json()).connectionString).toBe(connectionString);
    expect((await (await api(key, "GET", "data/database")).json()).connectionString).toBe(connectionString);
    expect(sent("neon.tech")).toHaveLength(1);
    expect(JSON.stringify(await db.select().from(schema.stackDatabases))).not.toContain("neon.tech");
  });

  it("gives each project its own database and reports a missing vendor key", async () => {
    const a = await setup();
    const b = await setup({}, "other");
    const one = (await (await api(a.key, "POST", "data/database")).json()).connectionString;
    const two = (await (await api(b.key, "POST", "data/database")).json()).connectionString;
    expect(one).not.toBe(two);
    const c = await setup({}, "third");
    delete env.NEON_API_KEY;
    expect((await api(c.key, "POST", "data/database")).status).toBe(503);
  });
});
