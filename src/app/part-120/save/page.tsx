import { notFound, redirect } from "next/navigation";
import { savePart120TrialAction } from "@/app/p120/actions";
import { getProgram } from "@/programs";
import { getDesk, part120Enabled } from "@/programs/part-120/service";
import { RegistrationFields, TermsFields } from "@/ui/part120-desk";
import { SaveTrial } from "@/ui/save-trial";
import { currentActor } from "@/ui/session";
import { liveTrial, TRIAL_ORG } from "@/ui/trial";

// The feature flag and the cookie are read per request; without this the page is fixed at build time.
export const dynamic = "force-dynamic";

export default async function SavePart120({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (!part120Enabled()) notFound();
  const visitor = await liveTrial("part-120");
  if (!visitor) redirect("/part-120");
  const { company } = await getDesk(visitor, TRIAL_ORG);
  return (
    <SaveTrial program={getProgram("part-120")} company={company} actor={await currentActor()} error={(await searchParams).error} action={savePart120TrialAction}>
      <RegistrationFields />
      <p className="text-sm text-muted sm:col-span-2">
        You become the designated employer representative for this program. Your roster, events, and contractors are saved. Practice draws and their tests are not.
      </p>
      <TermsFields />
    </SaveTrial>
  );
}
