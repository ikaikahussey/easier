"use server";

import { notFound, redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { CryptoError } from "@/core/crypto";
import { companyFields } from "@/core/company";
import { editCompany, pickCompany, refreshCompany, setTrialCompany } from "@/core/services/company";
import { isTrial } from "@/core/services/trials";
import { ForbiddenError, NotFoundError, ValidationError } from "@/core/services/context";
import { addItem, addPilot, archiveItem, enroll, getDesk, openTrial, part135Enabled, recordEntry, saveTrial, setPilotArchived, setSeat } from "@/programs/part-135/service";
import { countStep } from "@/ui/funnel";
import { requireActor } from "@/ui/session";
import { HOUR, limit } from "@/ui/throttle";
import { currentTrial, forgetTrial, liveTrial, organizationFromForm, rememberTrial, TRIAL_ORG } from "@/ui/trial";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function message(err: unknown): string {
  if (err instanceof ValidationError) return err.issues.join(" · ");
  if (err instanceof ForbiddenError) return err.message;
  if (err instanceof NotFoundError || err instanceof CryptoError) return "Not found";
  console.error(err);
  return "Something went wrong. Please try again.";
}

/** Every Part 135 form posts here with an `op`. Works as a plain form post, without JavaScript. */
export async function p135Action(fd: FormData) {
  if (!part135Enabled()) notFound();
  // A trial desk posts the same forms; the visitor's cookie stands in for an account.
  const trial = fd.get("orgId") === TRIAL_ORG;
  const user = trial ? await currentTrial("part-135") : await requireActor();
  if (!user) redirect("/part-135");
  const s = (k: string) => {
    const v = fd.get(k);
    return typeof v === "string" ? v : "";
  };

  const orgId = s("orgId");
  if (!trial && !UUID.test(orgId)) notFound();
  const id = s("id");
  if (id && !UUID.test(id)) notFound();
  const pilot = s("pilot");
  const base = trial ? "/part-135/desk" : `/p135/${orgId}`;
  const back = `${base}?${pilot && UUID.test(pilot) ? `open=${pilot}` : "v=1"}`;

  try {
    switch (s("op")) {
      case "enroll":
        if (isTrial(user)) throw new ValidationError(["This desk is already open"]);
        await enroll(user, orgId, { timeZone: s("timeZone") });
        break;
      case "add_pilot":
        await addPilot(user, orgId, { name: s("name"), seat: s("seat") });
        break;
      case "seat":
        await setSeat(user, orgId, id, { seat: s("seat") });
        break;
      case "archive_pilot":
        await setPilotArchived(user, orgId, id, true);
        break;
      case "restore_pilot":
        await setPilotArchived(user, orgId, id, false);
        break;
      case "entry":
        await recordEntry(user, orgId, id, { item: s("item"), date: s("date"), due: s("due"), na: fd.get("na") === "on" });
        break;
      case "add_item":
        await addItem(user, orgId, { name: s("name"), months: /^\d{1,3}$/.test(s("months")) ? Number(s("months")) : undefined });
        break;
      case "archive_item":
        await archiveItem(user, orgId, id);
        break;
      case "company":
        if (!isTrial(user)) throw new ValidationError(["The company is your organization's name"]);
        await setTrialCompany(user, "part-135", s("company"));
        break;
      case "company_lookup":
        await refreshCompany(user, orgId, "part-135", (await getDesk(user, orgId)).orgName);
        break;
      case "company_pick":
        await pickCompany(user, orgId, "part-135", s("certificate"));
        break;
      case "company_details":
        await editCompany(user, orgId, "part-135", Object.fromEntries(companyFields.map((f) => [f, s(f)])));
        break;
      default:
        throw new ValidationError(["Unknown action"]);
    }
  } catch (err) {
    if (err && typeof err === "object" && "digest" in err) throw err; // redirect() and notFound() control flow
    redirect(`${back}&error=${encodeURIComponent(message(err))}`);
  }
  revalidatePath(base);
  redirect(back);
}

/** Opens a trial desk from the public page. */
export async function openPart135TrialAction(fd: FormData) {
  if (!part135Enabled()) notFound();
  try {
    await limit("trial", 20, HOUR);
    await rememberTrial("part-135", await openTrial({ company: String(fd.get("company") ?? ""), timeZone: String(fd.get("timeZone") ?? "") }));
    await countStep("part-135", "try");
  } catch (err) {
    redirect(`/part-135?open_error=${encodeURIComponent(message(err))}`);
  }
  redirect("/part-135/desk");
}

/** Starts an organization's desk with the records from the visitor's trial. */
export async function savePart135TrialAction(fd: FormData) {
  if (!part135Enabled()) notFound();
  const actor = await requireActor();
  const visitor = await liveTrial("part-135");
  if (!visitor) redirect("/part-135");
  let orgId: string;
  try {
    orgId = await organizationFromForm(actor, fd);
    await saveTrial(actor, orgId, visitor);
    await forgetTrial("part-135");
  } catch (err) {
    redirect(`/part-135/save?error=${encodeURIComponent(message(err))}`);
  }
  redirect(`/p135/${orgId}`);
}
