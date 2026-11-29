"use server";

import { redirect } from "next/navigation";
import type { FormState } from "@/app/actions";
import { parseForm } from "@/core/fields";
import { siteIsOpen } from "@/core/services/auth";
import { ValidationError } from "@/core/services/context";
import { findLine, saveStartDraft } from "@/start";
import { currentActor } from "@/ui/session";
import { setStartToken, startToken } from "@/ui/start-cookie";
import { HOUR, limit } from "@/ui/throttle";

const str = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === "string" ? v : "";
};

/** Saves a visitor's answers before any account exists, then shows the price and what comes next. */
export async function saveStartAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const slug = str(fd, "slug");
  try {
    // Before launch only invited accounts may start, and they start from their organization page.
    if (!siteIsOpen() && !(await currentActor())) throw new ValidationError(["Sign in to start"]);
    const line = findLine(slug);
    if (!line) throw new ValidationError(["Unknown service"]);
    let intake: unknown;
    if (line.kind === "product") {
      const parsed = parseForm(fd, line.product.intake);
      if (!parsed.ok) throw new ValidationError(parsed.errors);
      intake = parsed.data;
    }
    await limit("start", 30, HOUR);
    const token = await saveStartDraft(
      slug,
      { org: { name: str(fd, "orgName"), ein: str(fd, "ein"), website: str(fd, "website") }, period: str(fd, "period"), intake },
      await startToken(),
    );
    await setStartToken(token);
  } catch (err) {
    const values: Record<string, string> = {};
    for (const [k, v] of fd.entries()) if (typeof v === "string") values[k] = v;
    if (!(err instanceof ValidationError)) console.error(err);
    return { error: err instanceof ValidationError ? err.issues.join(" · ") : "Something went wrong. Please try again.", values };
  }
  redirect(`/start/${slug}/review`);
}
