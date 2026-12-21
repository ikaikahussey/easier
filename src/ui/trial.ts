import "server-only";
import { cookies } from "next/headers";
import { createOrganization } from "@/core/services/organizations";
import { ValidationError, type Actor } from "@/core/services/context";
import { TRIAL_TTL_MS, trialExists, type TrialVisitor } from "@/core/services/trials";

/** The value of the desk forms' `orgId` field when the desk is a trial. */
export const TRIAL_ORG = "trial";

const cookieName = (program: string) => `ec_trial_${program}`;

export async function currentTrial(program: string): Promise<TrialVisitor | undefined> {
  const trialToken = (await cookies()).get(cookieName(program))?.value;
  return trialToken ? { trialToken } : undefined;
}

/** The visitor's trial, only if it is still stored. */
export async function liveTrial(program: string): Promise<TrialVisitor | undefined> {
  const visitor = await currentTrial(program);
  return visitor && (await trialExists(visitor, program)) ? visitor : undefined;
}

export async function rememberTrial(program: string, visitor: TrialVisitor) {
  (await cookies()).set(cookieName(program), visitor.trialToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: TRIAL_TTL_MS / 1000,
  });
}

export async function forgetTrial(program: string) {
  (await cookies()).delete(cookieName(program));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The organization chosen on a save form: one the user already has, or a new one created from the name given. */
export async function organizationFromForm(actor: Actor, fd: FormData): Promise<string> {
  const chosen = fd.get("organization");
  if (typeof chosen === "string" && UUID.test(chosen)) return chosen; // enrollment checks membership
  const name = fd.get("newOrganization");
  if (typeof name !== "string" || !name.trim()) throw new ValidationError(["Choose an organization or enter a name for a new one"]);
  return (await createOrganization(actor, { name })).id;
}
