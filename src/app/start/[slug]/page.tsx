import { notFound, redirect } from "next/navigation";
import { allFields, objectToFormValues } from "@/core/fields";
import { siteIsOpen } from "@/core/services/auth";
import { findLine, lineName, lineOpen } from "@/start";
import { Notice, PageTitle, Shell } from "@/ui/components";
import { currentActor } from "@/ui/session";
import { pendingStart } from "@/ui/start-cookie";
import { StartForm } from "@/ui/start-form";
import { StartSteps } from "@/ui/start-steps";

export const dynamic = "force-dynamic";

/** Step 1: the service's questions, before any account exists. */
export default async function Start({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const line = findLine(slug);
  if (!line) notFound();
  const actor = await currentActor();
  if (actor && actor.role !== "client") redirect("/review");
  // Before launch, starting is for invited accounts, from their organization page.
  if (!siteIsOpen()) redirect(actor ? "/app" : "/");

  const status = lineOpen(line);
  const saved = await pendingStart(actor?.id);
  const mine = saved?.slug === slug ? saved : undefined;
  const product = line.kind === "product" ? line.product : undefined;
  const initial: Record<string, string> | undefined = mine && {
    orgName: mine.org.name,
    ein: mine.org.ein ?? "",
    website: mine.org.website ?? "",
    period: mine.period ?? "",
    ...(product ? objectToFormValues(allFields(product.intake), mine.intake as Record<string, unknown>) : {}),
  };

  return (
    <Shell actor={actor}>
      <PageTitle kicker={line.kind === "product" ? line.product.line : line.program.line}>{lineName(line)}</PageTitle>
      <p className="mb-4 max-w-2xl text-muted">{line.kind === "product" ? line.product.tagline : line.program.tagline}</p>
      {status.open ? (
        <>
          <StartSteps current={1} priced={!!product} />
          <p className="mb-6 max-w-2xl text-sm">
            {product ? "Answer these questions to see your flat price." : "Tell us who you are."} No account is needed until the last
            step, and nothing is charged here.
          </p>
          <StartForm
            slug={slug}
            periodLabel={product?.period.label}
            form={product?.intake}
            initial={initial}
            submitLabel={product ? "See your price" : "Continue"}
          />
        </>
      ) : (
        <Notice error={status.reason} />
      )}
    </Shell>
  );
}
