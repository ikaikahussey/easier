import { describe, expect, it } from "vitest";
import { paidCheckout, payFromEnv, paymentPageUrl, PayError, signEvent, verifyEvent, type Fetch, type PayEvent } from "@/core/pay";
import { payConfigured } from "@/core/launch";

const ENV = { EASIER_URL: "https://stack.example/", EASIER_TOKEN: "pk_site", EASIER_WEBHOOK_SECRET: "whsec_site" };
const NOW = Date.parse("2026-12-30T12:00:00Z");
const T = NOW / 1000;

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** A stand-in for Easier Pay that records what it was asked. */
function fake(answer: (url: string, body: any) => Response) {
  const calls: { url: string; auth: string | null; body: any }[] = [];
  const f: Fetch = async (input, init) => {
    const body = JSON.parse(String(init?.body));
    calls.push({ url: String(input), auth: new Headers(init?.headers).get("authorization"), body });
    return answer(String(input), body);
  };
  return { f, calls };
}

const event = (type: string, object: Record<string, unknown>, source = "pay"): PayEvent => ({ id: "dlv_1", source, type, created: "2026-12-30T12:00:00Z", data: { id: "evt_1", type, data: { object } } });

describe("Easier Pay client", () => {
  it("is off unless all three values are set", () => {
    expect(payFromEnv({})).toBeUndefined();
    expect(payFromEnv({ ...ENV, EASIER_WEBHOOK_SECRET: " " })).toBeUndefined();
    expect(payFromEnv({ ...ENV, EASIER_TOKEN: undefined })).toBeUndefined();
    expect(payFromEnv(ENV)).toBeDefined();
    expect(payConfigured({})).toBe(false);
    expect(payConfigured({ ...ENV, EASIER_URL: "" })).toBe(false);
    expect(payConfigured(ENV)).toBe(true);
  });

  it("asks for a payment page with the site's token and returns its address", async () => {
    const { f, calls } = fake(() => reply(200, { checkoutId: "cs_test_1", url: "https://checkout.stripe.com/c/pay/cs_test_1", applicationFeeCents: 30, account: "stack" }));
    const req = { amountCents: 29900, description: "Review", successUrl: "https://easier.company/ok", cancelUrl: "https://easier.company/no", reference: "order-1", customerEmail: "ops@air.example" };
    expect(await payFromEnv(ENV, f)!.checkout(req)).toEqual({ checkoutId: "cs_test_1", url: "https://checkout.stripe.com/c/pay/cs_test_1" });
    expect(calls).toEqual([{ url: "https://stack.example/pay/v1/checkout", auth: "Bearer pk_site", body: req }]);
  });

  it("asks whether a reference has been paid", async () => {
    const { f, calls } = fake(() => reply(200, { checkoutId: "cs_test_1", reference: "order-1", status: "paid", amountCents: 29900 }));
    expect(await payFromEnv(ENV, f)!.status({ reference: "order-1" })).toMatchObject({ status: "paid", amountCents: 29900 });
    expect(calls[0]).toMatchObject({ url: "https://stack.example/pay/v1/status", body: { reference: "order-1" } });
  });

  it("turns a refusal, a held request, an empty reply and a dead connection into PayError", async () => {
    const refused = payFromEnv(ENV, fake(() => reply(403, { error: { code: "stripe_not_connected", message: "Connect a Stripe account" } })).f)!;
    await expect(refused.status({ reference: "x" })).rejects.toMatchObject({ status: 403, code: "stripe_not_connected", message: "Connect a Stripe account" });
    const held = payFromEnv(ENV, fake(() => reply(202, { status: "pending_approval", approvalId: "apr_1" })).f)!;
    await expect(held.status({ reference: "x" })).rejects.toMatchObject({ status: 502, code: "pending_approval" });
    const empty = payFromEnv(ENV, fake(() => reply(200, {})).f)!;
    await expect(empty.checkout({ amountCents: 1, description: "d", successUrl: "s", cancelUrl: "c", reference: "r" })).rejects.toMatchObject({ code: "bad_reply" });
    const dead = payFromEnv(ENV, async () => {
      throw new Error("connect ECONNREFUSED");
    })!;
    await expect(dead.status({ reference: "x" })).rejects.toMatchObject({ status: 502, code: "unreachable" });
    await expect(dead.status({ reference: "x" })).rejects.toBeInstanceOf(PayError);
  });
});

describe("forwarded events", () => {
  const body = JSON.stringify(event("checkout.session.completed", { id: "cs_test_1", payment_status: "paid", amount_total: 29900, metadata: { reference: "order-1" } }));

  it("verify with the site's secret", () => {
    expect(verifyEvent(body, signEvent(body, "whsec_site", T), "whsec_site", NOW)).toMatchObject({ id: "dlv_1", type: "checkout.session.completed" });
    expect(payFromEnv(ENV)!.verify(body, signEvent(body, "whsec_site", T), NOW).source).toBe("pay");
  });

  it("sign in the format Easier Pay uses", () => {
    // t=<unix seconds>,v1=<hex HMAC-SHA256 of "t.body">. The digest was worked with openssl:
    //   printf '1.{}' | openssl dgst -sha256 -hmac secret
    expect(signEvent("{}", "secret", 1)).toBe("t=1,v1=1122767b193110cfec322b6f199b599edbf608ed087f2d27afb0b97d99523908");
  });

  it("refuse a wrong secret, a changed body, a stale or future time, and a missing or malformed header", () => {
    const sig = signEvent(body, "whsec_site", T);
    const refused = (b: string, s: string | null | undefined, now = NOW) => {
      try {
        verifyEvent(b, s, "whsec_site", now);
      } catch (err) {
        return (err as PayError).code;
      }
      return "accepted";
    };
    expect(refused(body, sig)).toBe("accepted");
    expect(refused(body, signEvent(body, "whsec_other", T))).toBe("invalid_signature");
    expect(refused(body.replace("29900", "100"), sig)).toBe("invalid_signature");
    expect(refused(body, sig, NOW + 301_000)).toBe("invalid_signature");
    expect(refused(body, sig, NOW - 301_000)).toBe("invalid_signature");
    expect(refused(body, sig, NOW + 299_000)).toBe("accepted");
    for (const s of [undefined, null, "", "v1=abc", `t=${T}`, `t=${T},v1=`, `t=abc,v1=${sig.split("v1=")[1]}`]) expect(refused(body, s), String(s)).toBe("invalid_signature");
    const notJson = "not json";
    expect(refused(notJson, signEvent(notJson, "whsec_site", T))).toBe("invalid_json");
  });

  it("recognize a completed payment and nothing else", () => {
    expect(paidCheckout(event("checkout.session.completed", { id: "cs_1", payment_status: "paid", amount_total: 29900, metadata: { reference: "order-1", project_id: "prj_1" } }))).toEqual({
      checkoutId: "cs_1",
      reference: "order-1",
      amountCents: 29900,
    });
    // A bank debit: completed while unpaid, then confirmed later.
    expect(paidCheckout(event("checkout.session.completed", { id: "cs_1", payment_status: "unpaid" }))).toBeUndefined();
    expect(paidCheckout(event("checkout.session.async_payment_succeeded", { id: "cs_1" }))).toEqual({ checkoutId: "cs_1" });
    expect(paidCheckout(event("checkout.session.expired", { id: "cs_1", payment_status: "unpaid" }))).toBeUndefined();
    expect(paidCheckout(event("invoice.paid", { id: "in_1", amount_paid: 4900 }))).toBeUndefined();
    expect(paidCheckout(event("checkout.session.completed", { id: "cs_1", payment_status: "paid" }, "comms"))).toBeUndefined();
    expect(paidCheckout({ id: "dlv_1", source: "pay", type: "checkout.session.completed", created: "", data: null })).toBeUndefined();
  });
});

describe("payment page address", () => {
  it("must be https, or this machine", () => {
    expect(paymentPageUrl("https://checkout.stripe.com/c/pay/cs_test_1")).toBe("https://checkout.stripe.com/c/pay/cs_test_1");
    expect(paymentPageUrl("http://localhost:3101/checkout/cs_1")).toBe("http://localhost:3101/checkout/cs_1");
    for (const bad of ["http://checkout.stripe.com/x", "javascript:alert(1)", "/pay/x", "", "ftp://localhost/x"]) expect(() => paymentPageUrl(bad), bad).toThrow(PayError);
  });
});
