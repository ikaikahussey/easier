import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { siteIsOpen } from "@/core/services/auth";
import { findLine, lineName } from "@/start";
import { buttonClass, Card, Notice, PageTitle, QuoteBox, Shell } from "@/ui/components";
import { currentActor } from "@/ui/session";
import { pendingStart } from "@/ui/start-cookie";
import { StartSteps } from "@/ui/start-steps";

export const dynamic = "force-dynamic";

/** Step 2: the price and what happens next. Account creation follows, and payment comes after the work. */
export default async function Review({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { slug } = await params;
  const { error } = await searchParams;
  const line = findLine(slug);
  if (!line) notFound();
  const actor = await currentActor();
  if (!siteIsOpen()) redirect(actor ? "/app" : "/");
  const draft = await pendingStart(actor?.id);
  if (!draft || draft.slug !== slug) redirect(`/start/${slug}`);
  const product = line.kind === "product" ? line.product : undefined;

  const next: string[] = product
    ? [
        "Create your account and confirm your email. Your answers are attached to it.",
        `Upload your documents and accept the engagement terms.`,
        `Software prepares the work. ${product.reviewerCredentials.join(" or ")} reviews and signs it.`,
        "You receive the signed work. Payment comes last: we invoice the price above after delivery.",
      ]
    : [
        "Create your account and confirm your email. Your organization is attached to it.",
        "Your designated employer representative accepts the program terms and opens the desk.",
        "The desk is in beta and has no published price. Nothing is charged.",
      ];

  return (
    <Shell actor={actor}>
      <PageTitle kicker={draft.org.name}>{lineName(line)}</PageTitle>
      <StartSteps current={2} priced={!!product} />
      <Notice error={error} />
      <div className="grid gap-x-6 md:grid-cols-2">
        {draft.quote && (
          <Card title="Your price">
            <QuoteBox quote={draft.quote} />
            <p className="mt-3 text-xs text-muted">Flat. It does not change with the time the work takes.</p>
          </Card>
        )}
        <Card title="What happens next">
          <ol className="list-decimal space-y-2 pl-5 text-sm">
            {next.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ol>
        </Card>
      </div>
      <div className="flex flex-wrap items-center gap-5">
        {actor ? (
          <Link href="/start/continue" className={buttonClass("primary")} prefetch={false}>
            Continue
          </Link>
        ) : (
          <>
            <Link href="/signup" className={buttonClass("primary")}>
              Create your account
            </Link>
            <Link href="/login" className="text-sm">
              I already have an account
            </Link>
          </>
        )}
        <Link href={`/start/${slug}`} className="text-sm">
          Change my answers
        </Link>
      </div>
      <p className="mt-4 text-xs text-muted">
        Your answers are saved, encrypted, for 14 days. They are deleted then if you have not created an account.
      </p>
    </Shell>
  );
}
