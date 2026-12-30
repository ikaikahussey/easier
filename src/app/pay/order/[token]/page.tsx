import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { resumeOrderAction } from "@/app/pay/actions";
import { formatUsd } from "@/core/money";
import { NotFoundError } from "@/core/services/context";
import { confirmOrder, type OrderView } from "@/core/services/orders";
import { Button, buttonClass, Card, Notice, PageTitle, Shell } from "@/ui/components";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Your order — easier.company", robots: { index: false } };

/** How many times the page reloads itself while a payment is being confirmed, five seconds apart. */
const MAX_RELOADS = 12;

const day = (d: Date) => d.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });

/**
 * An order's own page, opened from the payment page's return address: the receipt once it is
 * paid, a short wait while the payment is confirmed, or a way back to the payment page.
 */
export default async function OrderPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ returned?: string; cancelled?: string; error?: string }> }) {
  const { token } = await params;
  const { returned, cancelled, error } = await searchParams;
  const order = await confirmOrder(token).catch((e) => {
    if (e instanceof NotFoundError) notFound();
    throw e;
  });
  const here = `/pay/order/${token}`;
  const reloads = /^\d{1,2}$/.test(returned ?? "") ? Number(returned) : 0;
  const waiting = order.status === "open" && reloads >= 1 && !cancelled;
  return (
    <Shell>
      {order.status === "paid" ? <Paid order={order} /> : waiting ? <Confirming order={order} here={here} reloads={reloads} /> : <Unpaid order={order} token={token} error={error} />}
    </Shell>
  );
}

function Summary({ order }: { order: OrderView }) {
  const rows: [string, string][] = [
    ["Order", order.reference],
    ["For", order.offer.name],
    ["Company", order.company],
    [`Number of ${order.offer.counted}`, String(order.headcount)],
    ["Contact", `${order.contactName}, ${order.email}`],
    [order.status === "paid" ? "Paid" : "Price", formatUsd(order.amountCents)],
    ...(order.paidAt ? [["Date", `${day(order.paidAt)} (UTC)`] as [string, string]] : []),
  ];
  return (
    <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[12rem_1fr]">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted">{k}</dt>
          <dd className="font-bold">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function Paid({ order }: { order: OrderView }) {
  const contact = process.env.CONTACT_EMAIL?.trim();
  return (
    <>
      <PageTitle kicker={order.offer.name}>Payment received</PageTitle>
      <Notice success={`Thank you. We received ${formatUsd(order.amountCents)} for ${order.company}.`} />
      <Card title="Receipt">
        <Summary order={order} />
        <p className="mt-4 max-w-[72ch] text-xs text-muted">Keep this page&apos;s address to see the receipt again.</p>
      </Card>
      <Card title="What happens next">
        <ol className="list-decimal space-y-1 pl-6 text-sm">
          {order.offer.next.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ol>
        <p className="mt-4 max-w-[72ch] text-sm">
          {contact ? (
            <>
              Send the list to <a href={`mailto:${contact}?subject=${encodeURIComponent(`Order ${order.reference}: ${order.offer.name}`)}`}>{contact}</a> and quote order {order.reference}.
            </>
          ) : (
            <>Reply to the email you had from us with the list, and quote order {order.reference}.</>
          )}
        </p>
      </Card>
    </>
  );
}

function Confirming({ order, here, reloads }: { order: OrderView; here: string; reloads: number }) {
  const again = reloads < MAX_RELOADS;
  return (
    <>
      {again && <meta httpEquiv="refresh" content={`5;url=${here}?returned=${reloads + 1}`} />}
      <PageTitle kicker={order.offer.name}>{again ? "Confirming your payment" : "Payment not confirmed yet"}</PageTitle>
      <Notice
        success={
          again
            ? "Stripe is confirming the payment. This page checks again every few seconds."
            : "We have not heard from Stripe yet. If you paid, do not pay again: the payment will show here once it is confirmed."
        }
      />
      <Card title="Your order">
        <Summary order={order} />
        <p className="mt-4">
          <Link href={`${here}?returned=1`} className={buttonClass("quiet")}>
            Check again
          </Link>
        </p>
      </Card>
    </>
  );
}

function Unpaid({ order, token, error }: { order: OrderView; token: string; error?: string }) {
  return (
    <>
      <PageTitle kicker={order.offer.name}>Payment not finished</PageTitle>
      <Notice error={error} />
      <p className="mb-6 max-w-[68ch] text-[17px]">You have not been charged. Your order is saved, and you can pay when you are ready.</p>
      <Card title="Your order">
        <Summary order={order} />
        <form action={resumeOrderAction} className="mt-4">
          <input type="hidden" name="token" value={token} />
          <Button type="submit">Pay {formatUsd(order.amountCents)}</Button>
        </form>
        <p className="mt-3 max-w-[72ch] text-xs text-muted">You pay by card on a secure page run by Stripe. We never see or store your card number.</p>
      </Card>
    </>
  );
}
