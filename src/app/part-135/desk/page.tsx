import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { part135Enabled } from "@/programs/part-135/service";
import { Part135Desk } from "@/ui/part135-desk";
import { currentActor } from "@/ui/session";
import { liveTrial, TRIAL_ORG } from "@/ui/trial";

// The feature flag and the cookie are read per request; without this the page is fixed at build time.
export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Trial desk — easier.company", robots: { index: false } };

type Query = { view?: string; error?: string; open?: string };

/** The visitor's trial desk. No account: the desk belongs to the browser that opened it. */
export default async function TrialDesk({ searchParams }: { searchParams: Promise<Query> }) {
  if (!part135Enabled()) notFound();
  const visitor = await liveTrial("part-135");
  if (!visitor) redirect("/part-135");
  return <Part135Desk user={visitor} actor={await currentActor()} orgId={TRIAL_ORG} base="/part-135/desk" query={await searchParams} />;
}
