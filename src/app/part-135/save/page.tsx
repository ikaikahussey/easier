import { notFound, redirect } from "next/navigation";
import { savePart135TrialAction } from "@/app/p135/actions";
import { getProgram } from "@/programs";
import { part135Enabled } from "@/programs/part-135/service";
import { SaveTrial } from "@/ui/save-trial";
import { currentActor } from "@/ui/session";
import { liveTrial } from "@/ui/trial";

// The feature flag and the cookie are read per request; without this the page is fixed at build time.
export const dynamic = "force-dynamic";

export default async function SavePart135({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (!part135Enabled()) notFound();
  if (!(await liveTrial("part-135"))) redirect("/part-135");
  return <SaveTrial program={getProgram("part-135")} actor={await currentActor()} error={(await searchParams).error} action={savePart135TrialAction} />;
}
