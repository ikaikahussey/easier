import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { part120Enabled } from "@/programs/part-120/service";
import { Part120Desk } from "@/ui/part120-desk";
import { currentActor } from "@/ui/session";
import { liveTrial, TRIAL_ORG } from "@/ui/trial";

// The feature flag and the cookie are read per request; without this the page is fixed at build time.
export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Trial desk — easier.company", robots: { index: false } };

type Query = { view?: string; error?: string; open?: string };

/** The visitor's trial desk. No account: the desk belongs to the browser that opened it. */
export default async function TrialDesk({ searchParams }: { searchParams: Promise<Query> }) {
  if (!part120Enabled()) notFound();
  const visitor = await liveTrial("part-120");
  if (!visitor) redirect("/part-120");
  return <Part120Desk user={visitor} actor={await currentActor()} orgId={TRIAL_ORG} base="/part-120/desk" query={await searchParams} />;
}
