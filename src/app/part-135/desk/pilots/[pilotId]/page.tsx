import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { part135Enabled } from "@/programs/part-135/service";
import { OperatorPilotPage } from "@/ui/part135-operator-pilot";
import type { PilotQuery } from "@/ui/part135-pilot";
import { currentActor } from "@/ui/session";
import { liveTrial, TRIAL_ORG } from "@/ui/trial";

// The feature flag and the cookie are read per request; without this the page is fixed at build time.
export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Pilot — easier.company", robots: { index: false } };

/** One pilot of the visitor's trial desk. */
export default async function TrialPilot({ params, searchParams }: { params: Promise<{ pilotId: string }>; searchParams: Promise<PilotQuery> }) {
  if (!part135Enabled()) notFound();
  const visitor = await liveTrial("part-135");
  if (!visitor) redirect("/part-135");
  const { pilotId } = await params;
  return <OperatorPilotPage user={visitor} actor={await currentActor()} orgId={TRIAL_ORG} base="/part-135/desk" pilotId={pilotId} query={await searchParams} />;
}
