import { beforeEach, describe, expect, it } from "vitest";
import { withTenant, type Db } from "@/core/db/client";
import * as schema from "@/core/db/schema";
import { OFFERS, getOffer } from "@/core/offers";
import { PayError, signEvent, verifyEvent, type CheckoutRequest, type CheckoutStatus, type Pay } from "@/core/pay";
import { configureServices, ForbiddenError, NotFoundError, principal, ValidationError, type Actor } from "@/core/services/context";
import { confirmOrder, listOrders, paymentsOpen, recordPayEvent, resumeOrder, startOrder, UNPAID_DAYS } from "@/core/services/orders";
import { sha256 } from "@/core/crypto";
import { freshDb, makeUser } from "./helpers/db";

const SECRET = "whsec_test";
const BASE = "https://easier.example";
const SLUG = "part-135-review";
const NOW = new Date("2026-12-30T12:00:00Z");
const DAY = 24 * 3600_000;
const GOOD = { company: " Example Air LLC ", name: "Pat Example", email: " Ops@ExampleAir.example ", headcount: "6" };

/** A stand-in for Easier Pay: hands out payment pages and answers status from what the test marks paid. */
function fakePay() {
  const checkouts: CheckoutRequest[] = [];
  const paid = new Map<string, CheckoutStatus>();
  let fail: PayError | undefined;
  const pay: Pay = {
    async checkout(req) {
      if (fail) throw fail;
      checkouts.push(req);
      return { checkoutId: `cs_test_${checkouts.length}`, url: `https://checkout.stripe.com/c/pay/cs_test_${checkouts.length}` };
    },
    async status({ reference }) {
      if (fail) throw fail;
      const found = paid.get(reference);
      if (found) return found;
      const n = checkouts.findLastIndex((c) => c.reference === reference);
      if (n < 0) throw new PayError(404, "not_found", "checkout not found");
      return { checkoutId: `cs_test_${n + 1}`, reference, status: "open", amountCents: checkouts[n]!.amountCents };
    },
    verify: (raw, signature, nowMs) => verifyEvent(raw, signature, SECRET, nowMs),
  };
  return {
    pay,
    checkouts,
    /** Easier Pay now reports the reference as paid. */
    settle: (reference: string, checkoutId: string, amountCents = 29900) => paid.set(reference, { checkoutId, reference, status: "paid", amountCents }),
    break: (err: PayError | undefined) => (fail = err),
  };
}

/** The body and signature of the event Easier Pay forwards for a Stripe event. */
function forwarded(type: string, object: Record<string, unknown>, secret = SECRET, at = NOW): [string, string] {
  const body = JSON.stringify({ id: "dlv_1", source: "pay", type, created: at.toISOString(), data: { id: "evt_1", type, data: { object } } });
  return [body, signEvent(body, secret, Math.floor(at.getTime() / 1000))];
}
const completed = (id: string, reference: string | undefined, amount = 29900, at = NOW) =>
  forwarded("checkout.session.completed", { id, payment_status: "paid", amount_total: amount, currency: "usd", metadata: { project_id: "prj_1", ...(reference ? { reference } : {}) } }, SECRET, at);

let db: Db;
let stack: ReturnType<typeof fakePay>;
let admin: Actor;
let client: Actor;
const rows = () => db.select().from(schema.orders).orderBy(schema.orders.createdAt);

beforeEach(async () => {
  db = await freshDb();
  stack = fakePay();
  configureServices({ llm: undefined, pay: stack.pay });
  admin = await makeUser(db, "ada@orders.example", "admin");
  client = await makeUser(db, "client@orders.example");
});

describe("the offer", () => {
  it("is the records review at $299 for up to 10 pilots", () => {
    expect(OFFERS.map((o) => o.slug)).toEqual([SLUG]);
    expect(getOffer(SLUG)).toMatchObject({ priceCents: 29900, upTo: 10, counted: "pilots" });
    // /pay/order/<token> is the order's page, so no offer may take that address.
    expect(getOffer("order")).toBeUndefined();
  });
});

describe("starting an order", () => {
  it("stores who is buying, opens a payment page for the offer's price, and keeps only the token's hash", async () => {
    const { token, url } = await startOrder(SLUG, GOOD, BASE, NOW);
    expect(url).toBe("https://checkout.stripe.com/c/pay/cs_test_1");
    const [row] = await rows();
    expect(row).toMatchObject({ offer: SLUG, amountCents: 29900, company: "Example Air LLC", contactName: "Pat Example", email: "ops@exampleair.example", headcount: 6, status: "open", checkoutId: "cs_test_1", paidAt: null });
    expect(row!.tokenHash).toBe(sha256(token));
    expect(JSON.stringify(row)).not.toContain(token);
    expect(stack.checkouts).toEqual([
      {
        amountCents: 29900,
        description: "Part 135 pilot records review for Example Air LLC",
        reference: row!.id,
        customerEmail: "ops@exampleair.example",
        successUrl: `${BASE}/pay/order/${token}?returned=1`,
        cancelUrl: `${BASE}/pay/order/${token}?cancelled=1`,
      },
    ]);
  });

  it("refuses what the form should have caught, and opens no payment page", async () => {
    const issues = async (input: Record<string, string>) => {
      try {
        await startOrder(SLUG, { ...GOOD, ...input }, BASE, NOW);
      } catch (err) {
        if (err instanceof ValidationError) return err.issues;
        throw err;
      }
      return [];
    };
    expect(await issues({ company: " " })).toEqual(["Company is required"]);
    expect(await issues({ name: "" })).toEqual(["Your name is required"]);
    expect(await issues({ name: "x".repeat(201) })).toEqual(["Your name is too long"]);
    expect(await issues({ email: "ops at exampleair" })).toEqual(["Enter a work email address"]);
    for (const headcount of ["", "0", "-3", "2.5", "six"]) expect(await issues({ headcount }), headcount).toEqual(["Enter the number of pilots"]);
    expect(await issues({ headcount: "11" })).toEqual(["This price covers up to 10 pilots. For more, ask us for a quote"]);
    expect(await issues({ company: "", name: "", email: "", headcount: "" })).toHaveLength(4);
    expect(await issues({ headcount: "10" })).toEqual([]);
    expect(await rows()).toHaveLength(1);
    expect(stack.checkouts).toHaveLength(1);
  });

  it("knows only the offers in the catalog, and nothing when payments are off", async () => {
    await expect(startOrder("anything", GOOD, BASE, NOW)).rejects.toThrow(NotFoundError);
    expect(paymentsOpen()).toBe(true);
    configureServices({ llm: undefined });
    expect(paymentsOpen()).toBe(false);
    await expect(startOrder(SLUG, GOOD, BASE, NOW)).rejects.toThrow(NotFoundError);
    expect(await rows()).toEqual([]);
  });

  it("stores nothing when the payment page cannot be opened, and says the buyer was not charged", async () => {
    stack.break(new PayError(403, "stripe_not_connected", "Connect a Stripe account"));
    await expect(startOrder(SLUG, GOOD, BASE, NOW)).rejects.toThrow(/could not be opened\. You have not been charged/);
    expect(await rows()).toEqual([]);
  });

  it("refuses a payment page that is not https", async () => {
    stack.pay.checkout = async () => ({ checkoutId: "cs_x", url: "http://checkout.example/cs_x" });
    await expect(startOrder(SLUG, GOOD, BASE, NOW)).rejects.toThrow(ValidationError);
    expect(await rows()).toEqual([]);
  });

  it("removes unpaid orders after 30 days and keeps paid ones", async () => {
    const old = new Date(NOW.getTime() - (UNPAID_DAYS + 1) * DAY);
    const unpaid = await startOrder(SLUG, { ...GOOD, company: "Left Unpaid" }, BASE, old);
    await startOrder(SLUG, { ...GOOD, company: "Paid Long Ago" }, BASE, old);
    const paidId = (await rows()).find((r) => r.company === "Paid Long Ago")!.id;
    expect(await recordPayEvent(...completed("cs_test_2", paidId, 29900, old), old)).toEqual({ paid: paidId });
    await startOrder(SLUG, { ...GOOD, company: "New Today" }, BASE, NOW);
    expect((await rows()).map((r) => r.company).sort()).toEqual(["New Today", "Paid Long Ago"]);
    await expect(confirmOrder(unpaid.token, NOW)).rejects.toThrow(NotFoundError);
  });
});

describe("the order's page", () => {
  it("is found by its token only", async () => {
    const { token } = await startOrder(SLUG, GOOD, BASE, NOW);
    const order = await confirmOrder(token, NOW);
    expect(order).toMatchObject({ status: "open", company: "Example Air LLC", headcount: 6, amountCents: 29900 });
    expect(order.reference).toBe(order.id.slice(0, 8).toUpperCase());
    expect(order.offer.slug).toBe(SLUG);
    await expect(confirmOrder(order.id, NOW)).rejects.toThrow(NotFoundError);
    await expect(confirmOrder("", NOW)).rejects.toThrow(NotFoundError);
    await expect(confirmOrder(`${token}x`, NOW)).rejects.toThrow(NotFoundError);
  });

  it("finds a payment by asking Easier Pay when the event has not arrived", async () => {
    const { token } = await startOrder(SLUG, GOOD, BASE, NOW);
    const [row] = await rows();
    expect((await confirmOrder(token, NOW)).status).toBe("open");
    stack.settle(row!.id, "cs_test_1");
    const later = new Date(NOW.getTime() + 60_000);
    expect(await confirmOrder(token, later)).toMatchObject({ status: "paid", paidAt: later });
    // A later look does not move the date.
    expect(await confirmOrder(token, new Date(NOW.getTime() + DAY))).toMatchObject({ status: "paid", paidAt: later });
  });

  it("does not take a payment of another amount as this order's", async () => {
    const { token } = await startOrder(SLUG, GOOD, BASE, NOW);
    stack.settle((await rows())[0]!.id, "cs_test_1", 100);
    expect((await confirmOrder(token, NOW)).status).toBe("open");
  });

  it("still shows the order when Easier Pay cannot be reached", async () => {
    const { token } = await startOrder(SLUG, GOOD, BASE, NOW);
    stack.break(new PayError(502, "unreachable", "Easier Pay did not answer"));
    expect((await confirmOrder(token, NOW)).status).toBe("open");
    stack.break(new PayError(404, "not_found", "checkout not found"));
    expect((await confirmOrder(token, NOW)).status).toBe("open");
  });

  it("opens a new payment page for an unpaid order, and none for a paid one", async () => {
    const { token } = await startOrder(SLUG, GOOD, BASE, NOW);
    const [row] = await rows();
    expect(await resumeOrder(token, BASE)).toEqual({ url: "https://checkout.stripe.com/c/pay/cs_test_2" });
    expect(stack.checkouts.map((c) => c.reference)).toEqual([row!.id, row!.id]);
    expect(stack.checkouts[1]).toEqual(stack.checkouts[0]);
    expect((await rows())[0]!.checkoutId).toBe("cs_test_2");
    // The first page is paid after all: the order is paid, on the page that was paid.
    expect(await recordPayEvent(...completed("cs_test_1", row!.id), NOW)).toEqual({ paid: row!.id });
    expect((await rows())[0]).toMatchObject({ status: "paid", checkoutId: "cs_test_1" });
    expect(await resumeOrder(token, BASE)).toBeUndefined();
    expect(stack.checkouts).toHaveLength(2);
    await expect(resumeOrder("no-such-token", BASE)).rejects.toThrow(NotFoundError);
  });
});

describe("paid events", () => {
  it("mark the order paid once, however often the event is sent", async () => {
    const { token } = await startOrder(SLUG, GOOD, BASE, NOW);
    const [row] = await rows();
    const event = completed("cs_test_1", row!.id);
    expect(await recordPayEvent(...event, NOW)).toEqual({ paid: row!.id });
    const later = new Date(NOW.getTime() + 120_000);
    expect(await recordPayEvent(...event, later)).toEqual({ paid: row!.id });
    expect(await confirmOrder(token, later)).toMatchObject({ status: "paid", paidAt: NOW });
    expect(await rows()).toHaveLength(1);
  });

  it("find the order by its payment page when the event carries no reference", async () => {
    await startOrder(SLUG, GOOD, BASE, NOW);
    const [row] = await rows();
    expect(await recordPayEvent(...completed("cs_test_1", undefined), NOW)).toEqual({ paid: row!.id });
    expect(await recordPayEvent(...forwarded("checkout.session.async_payment_succeeded", { id: "cs_test_1" }), NOW)).toEqual({ paid: row!.id });
  });

  it("refuse a forged, altered or stale event", async () => {
    await startOrder(SLUG, GOOD, BASE, NOW);
    const [row] = await rows();
    const [body, signature] = completed("cs_test_1", row!.id);
    const code = async (b: string, s: string | null, at = NOW) => recordPayEvent(b, s, at).then(() => "accepted", (err) => (err as PayError).code);
    expect(await code(body, signEvent(body, "whsec_forged", Math.floor(NOW.getTime() / 1000)))).toBe("invalid_signature");
    expect(await code(body.replace(row!.id, crypto.randomUUID()), signature)).toBe("invalid_signature");
    expect(await code(body, null)).toBe("invalid_signature");
    expect(await code(body, signature, new Date(NOW.getTime() + 10 * 60_000))).toBe("invalid_signature");
    expect((await rows())[0]!.status).toBe("open");
    await expect(recordPayEvent(body, "t=1,v1=00", NOW)).rejects.toBeInstanceOf(PayError);
  });

  it("ignore everything that is not a payment of a known order for its own amount", async () => {
    await startOrder(SLUG, GOOD, BASE, NOW);
    const [row] = await rows();
    expect(await recordPayEvent(...forwarded("checkout.session.completed", { id: "cs_test_1", payment_status: "unpaid", metadata: { reference: row!.id } }), NOW)).toEqual({ ignored: "not a completed payment" });
    expect(await recordPayEvent(...forwarded("checkout.session.expired", { id: "cs_test_1" }), NOW)).toEqual({ ignored: "not a completed payment" });
    expect(await recordPayEvent(...forwarded("invoice.paid", { id: "in_1", amount_paid: 29900 }), NOW)).toEqual({ ignored: "not a completed payment" });
    expect(await recordPayEvent(...completed("cs_other", crypto.randomUUID()), NOW)).toEqual({ ignored: "unknown order" });
    expect(await recordPayEvent(...completed("cs_other", "not-a-uuid'; drop table orders; --"), NOW)).toEqual({ ignored: "unknown order" });
    expect(await recordPayEvent(...completed("cs_test_1", row!.id, 100), NOW)).toEqual({ ignored: "amount does not match the order" });
    expect((await rows())[0]).toMatchObject({ status: "open", paidAt: null });
  });

  it("are not accepted when payments are off", async () => {
    const event = completed("cs_test_1", crypto.randomUUID());
    configureServices({ llm: undefined });
    await expect(recordPayEvent(...event, NOW)).rejects.toThrow(NotFoundError);
  });
});

describe("who sees orders", () => {
  it("admins see every order, newest first; nobody else does", async () => {
    await startOrder(SLUG, { ...GOOD, company: "First Example" }, BASE, new Date(NOW.getTime() - DAY));
    await startOrder(SLUG, { ...GOOD, company: "Second Example" }, BASE, NOW);
    const first = (await rows())[0]!;
    await recordPayEvent(...completed("cs_test_1", first.id), NOW);
    expect((await listOrders(admin)).map((o) => [o.company, o.status])).toEqual([
      ["Second Example", "open"],
      ["First Example", "paid"],
    ]);
    await expect(listOrders(client)).rejects.toThrow(ForbiddenError);
    await expect(listOrders({ ...client, role: "reviewer" })).rejects.toThrow(ForbiddenError);
  });

  it("the restricted role cannot read or write the table", async () => {
    await startOrder(SLUG, GOOD, BASE, NOW);
    await expect(withTenant(principal(client), (tx) => tx.select().from(schema.orders))).rejects.toThrow();
    await expect(withTenant(principal(admin), (tx) => tx.update(schema.orders).set({ status: "paid" }))).rejects.toThrow();
  });
});
