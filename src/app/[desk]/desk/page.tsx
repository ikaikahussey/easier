import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { liveDesk } from "@/programs/desks";
import { DeskPage, type DeskQuery } from "@/ui/desk";
import { currentActor } from "@/ui/session";
import { liveTrial, TRIAL_ORG } from "@/ui/trial";

// The feature flag and the cookie are read per request; without this the page is fixed at build time.
export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Trial desk — easier.company", robots: { index: false } };

/** The visitor's trial desk. No account: the desk belongs to the browser that opened it. */
export default async function TrialDesk({ params, searchParams }: { params: Promise<{ desk: string }>; searchParams: Promise<DeskQuery> }) {
  const def = liveDesk((await params).desk);
  if (!def) notFound();
  const visitor = await liveTrial(def.slug);
  if (!visitor) redirect(`/${def.slug}`);
  return <DeskPage def={def} user={visitor} actor={await currentActor()} orgId={TRIAL_ORG} base={`/${def.slug}/desk`} query={await searchParams} />;
}
