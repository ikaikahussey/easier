"use server";

import { notFound, redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { CryptoError } from "@/core/crypto";
import { companyFields } from "@/core/company";
import { editCompany, pickCompany, refreshCompany, setTrialCompany } from "@/core/services/company";
import { isTrial } from "@/core/services/trials";
import { ForbiddenError, NotFoundError, ValidationError } from "@/core/services/context";
import {
  addItem,
  addPilot,
  addQuestion,
  archiveItem,
  archiveQuestion,
  assignTest,
  certifyTest,
  createLink,
  decideCredit,
  enroll,
  getDesk,
  openTrial,
  part135Enabled,
  recordCheck,
  recordEntry,
  recordMedical,
  revokeLink,
  saveTrial,
  setPilotArchived,
  setProfile,
  setSeat,
  submitByLink,
  submitCredit,
  submitCreditByLink,
  submitTest,
  withdrawTest,
  type CreditInput,
  type SignOff,
} from "@/programs/part-135/service";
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

/** Every field of a form whose name starts with `prefix`, keyed by the rest of the name. */
function group(fd: FormData, prefix: string): Record<string, string> {
  return Object.fromEntries([...fd].flatMap(([k, v]) => (k.startsWith(prefix) && typeof v === "string" ? [[k.slice(prefix.length), v]] : [])));
}

/** A test's answers, in question order. */
function answers(fd: FormData): string[] {
  const given: string[] = [];
  for (const [k, v] of Object.entries(group(fd, "q"))) if (/^\d{1,3}$/.test(k)) given[Number(k)] = v;
  return given;
}

function creditFields(fd: FormData): CreditInput {
  const s = (k: string) => String(fd.get(k) ?? "");
  return { item: s("item"), date: s("date"), provider: s("provider"), givenBy: s("givenBy"), class: s("class"), over40: fd.get("over40") === "on", notes: s("notes") };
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
  if (pilot && !UUID.test(pilot)) notFound();
  // A form on a pilot's own page returns there; the desk's forms return to the desk with that pilot open.
  const back = pilot && s("at") === "pilot" ? `${base}/pilots/${pilot}?v=1` : `${base}?${pilot ? `open=${pilot}` : "v=1"}`;
  const signOff = (): SignOff => ({ checkPilot: s("checkPilot"), certificate: s("certificate"), date: s("date"), attested: fd.get("attested") === "on" });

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
        await recordEntry(user, orgId, id || pilot, { item: s("item"), date: s("date"), due: s("due"), na: fd.get("na") === "on" });
        break;
      case "add_item":
        await addItem(user, orgId, { name: s("name"), months: /^\d{1,3}$/.test(s("months")) ? Number(s("months")) : undefined });
        break;
      case "archive_item":
        await archiveItem(user, orgId, id);
        break;
      case "profile":
        await setProfile(user, orgId, pilot, { aircraft: s("aircraft"), ifr: s("ifr") });
        break;
      case "medical":
        await recordMedical(user, orgId, pilot, { class: s("class"), examOn: s("examOn"), over40: fd.get("over40") === "on", atpRequired: fd.get("atpRequired") === "on" });
        break;
      case "add_question":
        await addQuestion(user, orgId, { subject: s("subject"), text: s("text"), correct: s("correct"), wrong: [s("wrong1"), s("wrong2"), s("wrong3")], why: s("why") });
        break;
      case "archive_question":
        await archiveQuestion(user, orgId, id);
        break;
      case "assign_test":
        await assignTest(user, orgId, pilot, { passMark: /^\d{1,3}$/.test(s("passMark")) ? Number(s("passMark")) : NaN });
        break;
      case "withdraw_test":
        await withdrawTest(user, orgId, id);
        break;
      case "submit_test":
        await submitTest(user, orgId, pilot, id, answers(fd));
        break;
      case "certify_test":
        await certifyTest(user, orgId, id, { ...signOff(), coverage: group(fd, "cover_"), reviewed: fd.get("reviewed") === "on" });
        break;
      case "record_check":
        await recordCheck(user, orgId, pilot, {
          ...signOff(),
          item: s("item"),
          aircraft: s("aircraft"),
          details: s("details"),
          marks: group(fd, "mark_"),
          result: s("result"),
          alsoCompetency: fd.get("alsoCompetency") === "on",
          notes: s("notes"),
        });
        break;
      case "submit_credit":
        await submitCredit(user, orgId, pilot, creditFields(fd));
        break;
      case "decide_credit":
        await decideCredit(user, orgId, id, {
          decision: s("decision"),
          decidedBy: s("decidedBy"),
          confirmed: fd.get("confirmed") === "on",
          atpRequired: fd.get("atpRequired") === "on",
          reason: s("reason"),
        });
        break;
      case "create_link":
        if (isTrial(user)) throw new ValidationError(["Save this desk to your organization to create a pilot link"]);
        await createLink(user, orgId, pilot);
        break;
      case "revoke_link":
        if (isTrial(user)) throw new ValidationError(["A trial desk has no pilot links"]);
        await revokeLink(user, orgId, pilot);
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
    redirect(`${back}${s("op") === "submit_test" ? `&test=${id}` : ""}&error=${encodeURIComponent(message(err))}`);
  }
  revalidatePath(base);
  redirect(back);
}

/** What a pilot can post from their private link: their test, and training for the employer to credit. */
export async function pilotLinkAction(fd: FormData) {
  if (!part135Enabled()) notFound();
  const token = String(fd.get("token") ?? "");
  const id = String(fd.get("id") ?? "");
  const credit = fd.get("op") === "submit_credit";
  if (!credit && !UUID.test(id)) notFound();
  const here = `/pilot/${encodeURIComponent(token)}`;
  try {
    if (credit) await submitCreditByLink(token, creditFields(fd));
    else await submitByLink(token, id, answers(fd));
  } catch (err) {
    if (err instanceof NotFoundError) notFound();
    redirect(`${here}?${credit ? "" : `test=${id}&`}error=${encodeURIComponent(message(err))}`);
  }
  redirect(here);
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
