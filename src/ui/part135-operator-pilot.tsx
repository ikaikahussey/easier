import { notFound } from "next/navigation";
import { p135Action } from "@/app/p135/actions";
import { NotFoundError, type Actor } from "@/core/services/context";
import { isTrial } from "@/core/services/trials";
import { todayIn } from "@/programs/part-120/rules";
import { getDesk, linkToken, type DeskUser } from "@/programs/part-135/service";
import { Shell } from "./components";
import { PilotPage, type PilotQuery } from "./part135-pilot";
import { TrialBanner } from "./save-trial";
import { siteUrl } from "./site-url";

/** A pilot's page as the operator sees it, on a saved desk or a trial. */
export async function OperatorPilotPage({ user, actor, orgId, base, pilotId, query }: { user: DeskUser; actor?: Actor; orgId: string; base: string; pilotId: string; query: PilotQuery }) {
  const desk = await getDesk(user, orgId).catch((e) => {
    if (e instanceof NotFoundError) notFound();
    throw e;
  });
  const pilot = desk.state?.pilots.find((p) => p.id === pilotId);
  if (!desk.state || !pilot) notFound();
  const today = todayIn(desk.state.program.timeZone, new Date());
  const token = isTrial(user) ? undefined : linkToken(orgId, pilot, today);
  return (
    <Shell actor={actor}>
      {isTrial(user) && <TrialBanner program="part-135" company={desk.company} action={p135Action} />}
      <PilotPage
        viewer="operator"
        state={desk.state}
        pilot={pilot}
        today={today}
        orgName={desk.orgName}
        here={`${base}/pilots/${pilot.id}`}
        desk={base}
        action={p135Action}
        hidden={{ orgId }}
        query={query}
        link={isTrial(user) ? null : token && `${siteUrl()}/pilot/${token}`}
      />
    </Shell>
  );
}
