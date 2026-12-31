"use server";

import { notFound, redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { CryptoError } from "@/core/crypto";
import { ForbiddenError, NotFoundError, ValidationError } from "@/core/services/context";
import { isTrial } from "@/core/services/trials";
import { liveDesk } from "@/programs/desks";
import {
  addItem,
  addQuestion,
  addSubject,
  archiveItem,
  archiveQuestion,
  assignTest,
  certifyTest,
  createLink,
  enroll,
  linkDesk,
  openTrial,
  recordCompletion,
  recordTraining,
  revokeLink,
  saveTrial,
  setArchived,
  setChoice,
  setDue,
  setFiscalYearEnd,
  setNotApplicable,
  setTrialCompany,
  submitByLink,
  submitTest,
  withdrawTest,
} from "@/programs/desks/service";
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

const field = (fd: FormData) => (k: string) => {
  const v = fd.get(k);
  return typeof v === "string" ? v : "";
};

/** A test's answers, in question order. */
function answers(fd: FormData): string[] {
  const given: string[] = [];
  for (const [k, v] of fd) if (/^q\d{1,3}$/.test(k) && typeof v === "string") given[Number(k.slice(1))] = v;
  return given;
}

const whole = (v: string) => (/^\d{1,3}$/.test(v) ? Number(v) : NaN);

/** Every form on a definition-driven desk posts here with its desk and an `op`. Works as a plain form post, without JavaScript. */
export async function deskAction(fd: FormData) {
  const s = field(fd);
  const def = liveDesk(s("desk"));
  if (!def) notFound();
  const slug = def.slug;
  // A trial desk posts the same forms; the visitor's cookie stands in for an account.
  const trial = s("orgId") === TRIAL_ORG;
  const user = trial ? await currentTrial(slug) : await requireActor();
  if (!user) redirect(`/${slug}`);

  const orgId = s("orgId");
  if (!trial && !UUID.test(orgId)) notFound();
  const id = s("id");
  if (id && !UUID.test(id)) notFound();
  const subject = s("subject");
  if (subject && !UUID.test(subject)) notFound();
  const op = s("op");
  const base = trial ? `/${slug}/desk` : `/d/${slug}/${orgId}`;
  // Forms in a file return to the desk with that file open.
  const FILE_OPS = ["complete", "due", "na", "applies", "choice", "training", "assign_test", "create_link", "revoke_link"];
  const openId = FILE_OPS.includes(op) ? id : subject;
  const back = `${base}?${openId ? `open=${openId}` : "v=1"}`;
  const signed = () => ({ by: s("by"), title: s("title"), attested: fd.get("attested") === "on" });

  try {
    switch (op) {
      case "enroll":
        if (isTrial(user)) throw new ValidationError(["This desk is already open"]);
        await enroll(user, slug, orgId, { timeZone: s("timeZone") });
        break;
      case "add":
        await addSubject(user, slug, orgId, { kind: s("kind"), name: s("name"), detail: s("detail") });
        break;
      case "archive":
        await setArchived(user, slug, orgId, id, true);
        break;
      case "restore":
        await setArchived(user, slug, orgId, id, false);
        break;
      case "fiscal_year":
        await setFiscalYearEnd(user, slug, orgId, { month: whole(s("month")) });
        break;
      case "complete":
        await recordCompletion(user, slug, orgId, id, { duty: s("duty"), date: s("date"), ...signed(), note: s("note"), counts: s("counts"), next: s("next") });
        break;
      case "due":
        await setDue(user, slug, orgId, id, { duty: s("duty"), due: s("due") });
        break;
      case "na":
        await setNotApplicable(user, slug, orgId, id, { duty: s("duty"), reason: s("reason") });
        break;
      case "applies":
        await setNotApplicable(user, slug, orgId, id, { duty: s("duty"), clear: true });
        break;
      case "choice":
        await setChoice(user, slug, orgId, id, { duty: s("duty"), choice: s("choice") });
        break;
      case "add_item":
        await addItem(user, slug, orgId, { name: s("name"), months: whole(s("months")), due: s("due") });
        break;
      case "archive_item":
        await archiveItem(user, slug, orgId, id);
        break;
      case "training":
        await recordTraining(user, slug, orgId, id, { course: s("course"), date: s("date"), ...signed() });
        break;
      case "add_question":
        await addQuestion(user, slug, orgId, { course: s("course"), text: s("text"), correct: s("correct"), wrong: [s("wrong1"), s("wrong2"), s("wrong3")], why: s("why") });
        break;
      case "archive_question":
        await archiveQuestion(user, slug, orgId, id);
        break;
      case "assign_test":
        await assignTest(user, slug, orgId, id, { course: s("course"), passMark: whole(s("passMark")) });
        break;
      case "withdraw_test":
        await withdrawTest(user, slug, orgId, id);
        break;
      case "submit_test":
        await submitTest(user, slug, orgId, subject, id, { given: answers(fd), statement: fd.get("statement") === "on" });
        break;
      case "certify_test":
        await certifyTest(user, slug, orgId, id, { ...signed(), date: s("date") });
        break;
      case "create_link":
        if (isTrial(user)) throw new ValidationError(["Save this desk to your organization to create a link"]);
        await createLink(user, slug, orgId, id);
        break;
      case "revoke_link":
        if (isTrial(user)) throw new ValidationError(["A trial desk has no links"]);
        await revokeLink(user, slug, orgId, id);
        break;
      case "company":
        if (!isTrial(user)) throw new ValidationError(["The company is your organization's name"]);
        await setTrialCompany(user, slug, s("company"));
        break;
      default:
        throw new ValidationError(["Unknown action"]);
    }
  } catch (err) {
    if (err && typeof err === "object" && "digest" in err) throw err; // redirect() and notFound() control flow
    // A test that could not be submitted returns to the test, with nothing the person chose lost from the record: nothing was saved.
    redirect(`${op === "submit_test" ? `${base}?take=${id}` : back}&error=${encodeURIComponent(message(err))}`);
  }
  revalidatePath(base);
  // A test taken on this device ends on the test-taker's own result, with the questions they missed, not on the desk.
  redirect(op === "submit_test" ? `${base}?take=${id}` : back);
}

/**
 * What a test-taker can post from their private link: one test, once. Limited per network
 * address, so the form cannot be used to hammer the server with guesses at a link.
 */
export async function takerLinkAction(fd: FormData) {
  const s = field(fd);
  const token = s("token");
  const id = s("id");
  if (!UUID.test(id)) notFound();
  const here = `/t/${encodeURIComponent(token)}`;
  try {
    if (!liveDesk(linkDesk(token))) throw new NotFoundError();
    await limit("taker", 60, HOUR);
    await submitByLink(token, id, { given: answers(fd), statement: fd.get("statement") === "on" });
  } catch (err) {
    if (err instanceof NotFoundError || err instanceof CryptoError) notFound();
    redirect(`${here}?test=${id}&error=${encodeURIComponent(message(err))}`);
  }
  redirect(here);
}

/** Opens a trial desk from a desk's public page. */
export async function openDeskTrialAction(fd: FormData) {
  const s = field(fd);
  const def = liveDesk(s("desk"));
  if (!def) notFound();
  try {
    await limit("trial", 20, HOUR);
    await rememberTrial(def.slug, await openTrial(def.slug, { company: s("company"), timeZone: s("timeZone") }));
    await countStep(def.slug, "try");
  } catch (err) {
    redirect(`/${def.slug}?open_error=${encodeURIComponent(message(err))}`);
  }
  redirect(`/${def.slug}/desk`);
}

/** Starts an organization's desk with the records from the visitor's trial. */
export async function saveDeskTrialAction(fd: FormData) {
  const s = field(fd);
  const def = liveDesk(s("desk"));
  if (!def) notFound();
  const actor = await requireActor();
  const visitor = await liveTrial(def.slug);
  if (!visitor) redirect(`/${def.slug}`);
  let orgId: string;
  try {
    orgId = await organizationFromForm(actor, fd);
    await saveTrial(actor, def.slug, orgId, visitor);
    await forgetTrial(def.slug);
  } catch (err) {
    redirect(`/${def.slug}/save?error=${encodeURIComponent(message(err))}`);
  }
  redirect(`/d/${def.slug}/${orgId}`);
}
