import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { startOrderAction } from "@/app/pay/actions";
import { formatUsd } from "@/core/money";
import { getOffer, offerTerms } from "@/core/offers";
import { NAME_MAX, paymentsOpen } from "@/core/services/orders";
import { COMPANY_MAX } from "@/core/services/trials";
import { Button, Card, inputClass, Notice, PageTitle, Shell } from "@/ui/components";
import { currentActor } from "@/ui/session";

// Whether payments are open is read per request; without this the page is fixed at build time.
export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ offer: string }> }): Promise<Metadata> {
  const offer = getOffer((await params).offer);
  // Reached by a link we send, not by search.
  return { title: `${offer?.name ?? "Order"} — easier.company`, description: offer?.summary, robots: { index: false } };
}

/** An offer and its order form. Submitting it opens the payment page. */
export default async function OfferPage({ params, searchParams }: { params: Promise<{ offer: string }>; searchParams: Promise<{ error?: string }> }) {
  const offer = getOffer((await params).offer);
  if (!offer || !paymentsOpen()) notFound();
  const { error } = await searchParams;
  const price = formatUsd(offer.priceCents);
  const contact = process.env.CONTACT_EMAIL?.trim();
  return (
    <Shell actor={await currentActor()}>
      <PageTitle kicker={offer.audience}>{offer.name}</PageTitle>
      <p className="mb-6 max-w-[68ch] text-[17px]">{offer.summary}</p>

      <Card title="Price">
        <p className="text-3xl font-bold tabular-nums">{price}</p>
        <p className="mt-2 max-w-[72ch] text-sm">{offerTerms(offer)}</p>
        <p className="mt-2 max-w-[72ch] text-sm">
          More than {offer.upTo} {offer.counted}? {contact ? <a href={`mailto:${contact}`}>Ask us for a quote</a> : "Ask us for a quote"}.
        </p>
      </Card>

      <div className="grid gap-x-6 md:grid-cols-2">
        <Card title="What the report covers">
          <ul className="list-disc space-y-1 pl-6 text-sm">
            {offer.covers.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </Card>
        <Card title="After you pay">
          <ol className="list-decimal space-y-1 pl-6 text-sm">
            {offer.next.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ol>
        </Card>
      </div>

      <Card title="What it does not do">
        <ul className="list-disc space-y-1 pl-6 text-sm">
          {offer.limits.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      </Card>

      <section id="order" className="scroll-mt-6">
        <Card title="Order">
          <Notice error={error} />
          <form action={startOrderAction} className="grid gap-4 sm:grid-cols-2">
            <input type="hidden" name="offer" value={offer.slug} />
            <label className="block sm:col-span-2">
              <span className="mb-1 block text-sm font-medium">Company *</span>
              <input name="company" required maxLength={COMPANY_MAX} autoComplete="organization" className={inputClass} />
            </label>
            <label className="block">
              <span className="mb-1 block text-sm font-medium">Your name *</span>
              <input name="name" required maxLength={NAME_MAX} autoComplete="name" className={inputClass} />
            </label>
            <label className="block">
              <span className="mb-1 block text-sm font-medium">Work email *</span>
              <input name="email" type="email" required autoComplete="email" className={inputClass} />
            </label>
            <label className="block">
              <span className="mb-1 block text-sm font-medium">Number of {offer.counted} *</span>
              <input name="headcount" type="number" inputMode="numeric" required min={1} max={offer.upTo} className={inputClass} />
            </label>
            <div className="sm:col-span-2">
              <Button type="submit">Continue to payment: {price}</Button>
              <p className="mt-3 max-w-[72ch] text-xs text-muted">
                You pay by card on a secure page run by Stripe. We never see or store your card number. Nothing is charged until you confirm on that page. Ordering is subject to the{" "}
                <Link href="/terms">terms</Link> and <Link href="/privacy">privacy policy</Link>.
              </p>
            </div>
          </form>
        </Card>
      </section>
    </Shell>
  );
}
