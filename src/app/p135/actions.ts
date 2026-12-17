"use server";

import { notFound, redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { CryptoError } from "@/core/crypto";
import { ForbiddenError, NotFoundError, ValidationError } from "@/core/services/context";
import { addItem, addPilot, archiveItem, enroll, part135Enabled, recordEntry, setPilotArchived, setSeat } from "@/programs/part-135/service";
import { requireActor } from "@/ui/session";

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
  const actor = await requireActor();
  const s = (k: string) => {
    const v = fd.get(k);
    return typeof v === "string" ? v : "";
  };

  const orgId = s("orgId");
  if (!UUID.test(orgId)) notFound();
  const id = s("id");
  if (id && !UUID.test(id)) notFound();
  const pilot = s("pilot");
  const back = `/p135/${orgId}?${pilot && UUID.test(pilot) ? `open=${pilot}` : "v=1"}`;

  try {
    switch (s("op")) {
      case "enroll":
        await enroll(actor, orgId, { timeZone: s("timeZone") });
        break;
      case "add_pilot":
        await addPilot(actor, orgId, { name: s("name"), seat: s("seat") });
        break;
      case "seat":
        await setSeat(actor, orgId, id, { seat: s("seat") });
        break;
      case "archive_pilot":
        await setPilotArchived(actor, orgId, id, true);
        break;
      case "restore_pilot":
        await setPilotArchived(actor, orgId, id, false);
        break;
      case "entry":
        await recordEntry(actor, orgId, id, { item: s("item"), date: s("date"), due: s("due"), na: fd.get("na") === "on" });
        break;
      case "add_item":
        await addItem(actor, orgId, { name: s("name"), months: /^\d{1,3}$/.test(s("months")) ? Number(s("months")) : undefined });
        break;
      case "archive_item":
        await archiveItem(actor, orgId, id);
        break;
      default:
        throw new ValidationError(["Unknown action"]);
    }
  } catch (err) {
    if (err && typeof err === "object" && "digest" in err) throw err; // redirect() and notFound() control flow
    redirect(`${back}&error=${encodeURIComponent(message(err))}`);
  }
  revalidatePath(`/p135/${orgId}`);
  redirect(back);
}
