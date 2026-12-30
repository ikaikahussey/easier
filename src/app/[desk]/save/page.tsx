import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { saveDeskTrialAction } from "@/app/desks/actions";
import { getProgram } from "@/programs";
import { liveDesk } from "@/programs/desks";
import { getDesk } from "@/programs/desks/service";
import { SaveTrial } from "@/ui/save-trial";
import { currentActor } from "@/ui/session";
import { liveTrial, TRIAL_ORG } from "@/ui/trial";

// The feature flag and the cookie are read per request; without this the page is fixed at build time.
export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Save your desk — easier.company", robots: { index: false } };

export default async function SaveDesk({ params, searchParams }: { params: Promise<{ desk: string }>; searchParams: Promise<{ error?: string }> }) {
  const def = liveDesk((await params).desk);
  if (!def) notFound();
  const visitor = await liveTrial(def.slug);
  if (!visitor) redirect(`/${def.slug}`);
  const { company } = await getDesk(visitor, def.slug, TRIAL_ORG);
  return (
    <SaveTrial program={getProgram(def.slug)} company={company} actor={await currentActor()} error={(await searchParams).error} action={saveDeskTrialAction}>
      <input type="hidden" name="desk" value={def.slug} />
    </SaveTrial>
  );
}
