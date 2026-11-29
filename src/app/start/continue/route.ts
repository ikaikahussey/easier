import { redirect } from "next/navigation";
import { ForbiddenError, ValidationError } from "@/core/services/context";
import { WorkflowError } from "@/core/workflow";
import { attachStartDraft, claimStartDraft, findStartDraft } from "@/start";
import { currentActor } from "@/ui/session";
import { clearStartToken, startToken } from "@/ui/start-cookie";

/**
 * The end of the start-first journey. Attaches the visitor's saved answers to their account
 * and, once the account may onboard (email confirmed, terms accepted), turns them into an
 * organization and engagement. Until then it lands on the page that says what is still needed.
 */
export async function GET() {
  const actor = await currentActor();
  if (!actor) redirect("/signup");
  if (actor.role !== "client") redirect("/review");

  const token = await startToken();
  if (token) {
    await attachStartDraft(token, actor.id);
    await clearStartToken();
  }
  const draft = await findStartDraft({ userId: actor.id });
  if (!draft) redirect("/app");
  if (actor.emailVerified === false || actor.termsAccepted === false) redirect("/app");

  let dest: string | undefined;
  try {
    dest = await claimStartDraft(actor);
  } catch (err) {
    const known = err instanceof ValidationError || err instanceof WorkflowError || err instanceof ForbiddenError;
    if (!known) console.error(err);
    const text = err instanceof ValidationError ? err.issues.join(" · ") : known ? (err as Error).message : "Something went wrong. Please try again.";
    redirect(`/start/${draft.slug}/review?error=${encodeURIComponent(text)}`);
  }
  redirect(dest ?? "/app");
}
