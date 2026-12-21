import { notFound, redirect } from "next/navigation";
import { savePart135TrialAction } from "@/app/p135/actions";
import { getProgram } from "@/programs";
import { getDesk, part135Enabled } from "@/programs/part-135/service";
import { SaveTrial } from "@/ui/save-trial";
import { currentActor } from "@/ui/session";
import { liveTrial, TRIAL_ORG } from "@/ui/trial";

// The feature flag and the cookie are read per request; without this the page is fixed at build time.
export const dynamic = "force-dynamic";

export default async function SavePart135({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (!part135Enabled()) notFound();
  const visitor = await liveTrial("part-135");
  if (!visitor) redirect("/part-135");
  const { company } = await getDesk(visitor, TRIAL_ORG);
  return <SaveTrial program={getProgram("part-135")} company={company} actor={await currentActor()} error={(await searchParams).error} action={savePart135TrialAction} />;
}
