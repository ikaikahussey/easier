"use server";

import { notFound, redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { CryptoError } from "@/core/crypto";
import { ForbiddenError, NotFoundError, ValidationError } from "@/core/services/context";
import { companyFields } from "@/core/company";
import { editCompany, pickCompany, refreshCompany, setTrialCompany } from "@/core/services/company";
import { isTrial } from "@/core/services/trials";
import {
  acceptTerms,
  addContractor,
  addPerson,
  assignDuty,
  checkEnrollment,
  enroll,
  fileMis,
  logIncident,
  markReported,
  orderTest,
  part120Enabled,
  recordCollection,
  recordNotAdministered,
  recordPersonStep,
  recordResult,
  getDesk,
  openTrial,
  runDraw,
  saveTrial,
  setCoverage,
  setMisNotified,
} from "@/programs/part-120/service";
import { countStep } from "@/ui/funnel";
import { requireActor } from "@/ui/session";
import { currentTrial, forgetTrial, liveTrial, organizationFromForm, rememberTrial, TRIAL_ORG } from "@/ui/trial";
import { HOUR, limit } from "@/ui/throttle";

const VIEWS = ["dashboard", "roster", "random", "events", "records", "contractors", "audit", "mis"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function message(err: unknown): string {
  if (err instanceof ValidationError) return err.issues.join(" · ");
  if (err instanceof ForbiddenError) return err.message;
  if (err instanceof NotFoundError || err instanceof CryptoError) return "Not found";
  console.error(err);
  return "Something went wrong. Please try again.";
}

/** Every Part 120 form posts here with an `op`. Works as a plain form post, without JavaScript. */
export async function p120Action(fd: FormData) {
  if (!part120Enabled()) notFound();
  // A trial desk posts the same forms; the visitor's cookie stands in for an account.
  const trial = fd.get("orgId") === TRIAL_ORG;
  const user = trial ? await currentTrial("part-120") : await requireActor();
  if (!user) redirect("/part-120");
  /** For what a trial cannot do: enrollment and the annual filing are the employer's own acts. */
  const member = () => {
    if (isTrial(user)) throw new ForbiddenError("Save the desk to your organization to do this");
    return user;
  };
  const s = (k: string) => {
    const v = fd.get(k);
    return typeof v === "string" ? v : "";
  };
  const on = (k: string) => fd.get(k) === "on";
  const all = (k: string) => fd.getAll(k).filter((v): v is string => typeof v === "string");
  const opt = (k: string) => s(k) || undefined;

  const orgId = s("orgId");
  if (!trial && !UUID.test(orgId)) notFound();
  const view = VIEWS.includes(s("view")) ? s("view") : "dashboard";
  const id = s("id");
  if (id && !UUID.test(id)) notFound();
  const base = trial ? "/part-120/desk" : `/p120/${orgId}`;
  const back = `${base}?view=${view}${view === "roster" && s("person") && UUID.test(s("person")) ? `&open=${s("person")}` : ""}`;

  try {
    switch (s("op")) {
      case "enroll":
        if (!on("accept")) throw new ValidationError(["Accept the terms to start the program"]);
        await enroll(member(), orgId, { operation: s("operation"), registrationKind: s("registrationKind"), registrationRef: s("registrationRef"), timeZone: s("timeZone"), termsHash: s("termsHash"), signerName: s("signerName"), signerTitle: s("signerTitle") });
        break;
      case "accept_terms":
        if (!on("accept")) throw new ValidationError(["Accept the terms to continue"]);
        await acceptTerms(member(), orgId, { termsHash: s("termsHash"), signerName: s("signerName"), signerTitle: s("signerTitle") });
        break;
      case "add_person":
        await addPerson(user, orgId, { name: s("name"), title: s("title"), functions: all("functions"), supervisor: on("supervisor"), medical: on("medical"), airman: on("airman"), hiredOn: opt("hiredOn"), contractorId: opt("contractorId") });
        break;
      case "consent":
        await recordPersonStep(user, orgId, id, { step: "consent", on: s("on"), refused: s("refused") === "1" });
        break;
      case "asked":
        await recordPersonStep(user, orgId, id, { step: "asked", on: s("on"), admitted: on("admitted") });
        break;
      case "no_prior_dot":
        await recordPersonStep(user, orgId, id, { step: "no_prior_dot" });
        break;
      case "prior_employer":
        await recordPersonStep(user, orgId, id, { step: "prior_employer", name: s("name"), requestedOn: opt("requestedOn") });
        break;
      case "prior_response":
        await recordPersonStep(user, orgId, id, { step: "prior_response", index: Number(s("index")), receivedOn: s("receivedOn"), violation: on("violation") });
        break;
      case "good_faith":
        await recordPersonStep(user, orgId, id, { step: "good_faith", on: s("on"), note: s("note") });
        break;
      case "return_to_duty":
        await recordPersonStep(user, orgId, id, { step: "return_to_duty", on: s("on") });
        break;
      case "training":
        await recordPersonStep(user, orgId, id, { step: "training", kind: s("kind"), on: s("on"), minutes: Number(s("minutes")) });
        break;
      case "separate":
        await recordPersonStep(user, orgId, id, { step: "separate", on: s("on") });
        break;
      case "assign_duty":
        await assignDuty(user, orgId, id, { on: opt("on") });
        break;
      case "order_test":
        await orderTest(user, orgId, { personId: id, reason: s("reason"), substance: s("substance"), on: opt("on") });
        break;
      case "result":
        await recordResult(user, orgId, id, { result: s("result"), verifiedOn: s("verifiedOn"), collectedOn: opt("collectedOn") });
        break;
      case "collection":
        await recordCollection(user, orgId, id, { collectedLocal: s("collectedLocal"), delayReason: opt("delayReason") });
        break;
      case "not_administered":
        await recordNotAdministered(user, orgId, id, { reason: s("reason") });
        break;
      case "reported":
        await markReported(user, orgId, id, { to: s("to"), on: s("on") });
        break;
      case "draw":
        await runDraw(user, orgId);
        break;
      case "incident":
        await logIncident(user, orgId, { kind: s("kind"), personId: s("personId"), occurredLocal: s("occurredLocal"), note: s("note"), testingRequired: on("testingRequired") });
        break;
      case "add_contractor":
        await addContractor(user, orgId, { name: s("name"), work: s("work"), functions: all("functions") });
        break;
      case "coverage":
        await setCoverage(user, orgId, id, { coverage: s("coverage"), evidenceRef: opt("evidenceRef"), evidenceOn: opt("evidenceOn") });
        break;
      case "mis_notice":
        await setMisNotified(user, orgId, s("notified") === "1");
        break;
      case "mis_file":
        await fileMis(member(), orgId, { year: Number(s("year")), filedOn: s("filedOn"), certifiedBy: s("certifiedBy") });
        break;
      case "company":
        if (!isTrial(user)) throw new ValidationError(["The company is your organization's name"]);
        await setTrialCompany(user, "part-120", s("company"));
        break;
      case "company_lookup":
        await refreshCompany(user, orgId, "part-120", (await getDesk(user, orgId)).orgName);
        break;
      case "company_pick":
        await pickCompany(user, orgId, "part-120", s("certificate"));
        break;
      case "company_details":
        await editCompany(user, orgId, "part-120", Object.fromEntries(companyFields.map((f) => [f, s(f)])));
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
export async function openPart120TrialAction(fd: FormData) {
  if (!part120Enabled()) notFound();
  try {
    await limit("trial", 20, HOUR);
    await rememberTrial("part-120", await openTrial({ company: String(fd.get("company") ?? ""), operation: String(fd.get("operation") ?? ""), timeZone: String(fd.get("timeZone") ?? "") }));
    await countStep("part-120", "try");
  } catch (err) {
    redirect(`/part-120?open_error=${encodeURIComponent(message(err))}`);
  }
  redirect("/part-120/desk?view=roster");
}

/** Enrolls an organization with the records from the visitor's trial desk. */
export async function savePart120TrialAction(fd: FormData) {
  if (!part120Enabled()) notFound();
  const actor = await requireActor();
  const visitor = await liveTrial("part-120");
  if (!visitor) redirect("/part-120");
  const s = (k: string) => String(fd.get(k) ?? "");
  let orgId: string;
  try {
    if (fd.get("accept") !== "on") throw new ValidationError(["Accept the terms to start the program"]);
    const input = { registrationKind: s("registrationKind"), registrationRef: s("registrationRef"), termsHash: s("termsHash"), signerName: s("signerName"), signerTitle: s("signerTitle") };
    checkEnrollment(input);
    orgId = await organizationFromForm(actor, fd);
    await saveTrial(actor, orgId, visitor, input);
    await forgetTrial("part-120");
  } catch (err) {
    redirect(`/part-120/save?error=${encodeURIComponent(message(err))}`);
  }
  redirect(`/p120/${orgId}`);
}
