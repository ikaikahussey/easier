"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { parseAmount } from "@/core/money";
import { ForbiddenError, NotFoundError, ValidationError } from "@/core/services/context";
import { decideBatch, decideTemplate, releaseHeld } from "@/stack/comms";
import { provisionDatabase } from "@/stack/data";
import { NotConfiguredError, ProviderError } from "@/stack/deps";
import { createKey, createProject, listProjects, revokeKey, updateProject } from "@/stack/projects";
import { requireAdmin } from "@/ui/session";

const PATH = "/admin/stack";
/** A new key is shown once, on the next page load, from a cookie that lasts two minutes. */
const KEY_COOKIE = "stack_new_key";

const str = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === "string" ? v : "";
};

function cap(raw: string): number {
  try {
    return parseAmount(raw);
  } catch {
    throw new ValidationError(["The monthly cap must be a dollar amount."]);
  }
}

function message(err: unknown): string {
  if (err instanceof ValidationError) return err.issues.join(" ");
  if (err instanceof NotFoundError || err instanceof NotConfiguredError || err instanceof ProviderError) return err.message;
  if (err instanceof ForbiddenError) return "Not allowed.";
  console.error("[stack] admin action failed", err);
  return "Something went wrong.";
}

async function attempt(fn: () => Promise<string | void>): Promise<never> {
  let done: string | void;
  try {
    done = await fn();
  } catch (err) {
    if (err && typeof err === "object" && "digest" in err) throw err; // redirect() control flow
    redirect(`${PATH}?error=${encodeURIComponent(message(err))}`);
  }
  revalidatePath(PATH);
  redirect(done ? `${PATH}?done=${encodeURIComponent(done)}` : PATH);
}

export async function createProjectAction(fd: FormData) {
  const actor = await requireAdmin();
  await attempt(async () => {
    await createProject(actor, { name: str(fd, "name"), slug: str(fd, "slug") });
    return "Project created.";
  });
}

export async function updateProjectAction(fd: FormData) {
  const actor = await requireAdmin();
  await attempt(async () => {
    await updateProject(actor, str(fd, "projectId"), {
      name: str(fd, "name"),
      monthlyCapCents: cap(str(fd, "monthlyCap")),
      timeZone: str(fd, "timeZone"),
      smsFrom: str(fd, "smsFrom"),
      emailFrom: str(fd, "emailFrom"),
      postalAddress: str(fd, "postalAddress"),
      webhookUrl: str(fd, "webhookUrl"),
      stripeAccount: str(fd, "stripeAccount"),
    });
    return "Settings saved.";
  });
}

export async function createKeyAction(fd: FormData) {
  const actor = await requireAdmin();
  await attempt(async () => {
    const { key } = await createKey(actor, str(fd, "projectId"));
    (await cookies()).set(KEY_COOKIE, key, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", path: PATH, maxAge: 120 });
    return "Key created. Copy it now; it is shown for two minutes and cannot be shown again.";
  });
}

export async function revokeKeyAction(fd: FormData) {
  const actor = await requireAdmin();
  await attempt(async () => {
    await revokeKey(actor, str(fd, "keyId"));
    return "Key revoked.";
  });
}

export async function decideTemplateAction(fd: FormData) {
  const actor = await requireAdmin();
  await attempt(async () => {
    const approve = str(fd, "decision") === "approve";
    await decideTemplate(actor, str(fd, "templateId"), approve);
    return approve ? "Template approved. Messages that use it now go out without a second approval." : "Template rejected.";
  });
}

export async function decideBatchAction(fd: FormData) {
  const actor = await requireAdmin();
  await attempt(async () => {
    const r = await decideBatch(actor, str(fd, "batchId"), str(fd, "decision") === "approve");
    if (!r) return "Rejected. Nothing was sent.";
    const extra = [r.failed && `${r.failed} failed`, r.held && `${r.held} held at the cap`, r.suppressed && `${r.suppressed} skipped (opted out)`].filter(Boolean);
    return `Sent ${r.sent}.${extra.length ? ` ${extra.join(", ")}.` : ""}`;
  });
}

export async function releaseHeldAction(fd: FormData) {
  const actor = await requireAdmin();
  await attempt(async () => {
    const r = await releaseHeld(actor, str(fd, "projectId"));
    return `Sent ${r.sent}. ${r.held} still held at the cap.`;
  });
}

export async function createDatabaseAction(fd: FormData) {
  const actor = await requireAdmin();
  await attempt(async () => {
    const project = (await listProjects(actor)).find((p) => p.id === str(fd, "projectId"));
    if (!project) throw new NotFoundError("Project not found");
    const db = await provisionDatabase(project);
    return db.created ? "Database created. The app reads its connection string with the project key." : "This project already has a database.";
  });
}
