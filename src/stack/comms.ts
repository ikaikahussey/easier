import { and, asc, desc, eq, inArray, lt, sql } from "drizzle-orm";
import { openSystem, sealSystem, sha256, sign, verify } from "@/core/crypto";
import { withSystem } from "@/core/db/client";
import { stackBatches, stackMessages, stackProjects, stackSuppressions, stackTemplates, stackUsage } from "@/core/db/schema";
import { publicBaseUrl } from "@/core/launch";
import { NotFoundError, ValidationError, type Actor } from "@/core/services/context";
import { NotConfiguredError, ProviderError, stackDeps } from "./deps";
import { getProject, monthUsage, requireStackAdmin, type Project } from "./projects";
import { sendEmail, sendSms } from "./providers";
import {
  inboundIntent,
  messageCostMicros,
  normalizeAddress,
  normalizePhone,
  renderTemplate,
  smsSegments,
  withStopLine,
  withinTextingHours,
  type Channel,
} from "./text";

/**
 * Easier Comms. Nothing goes out until a person has approved it:
 *   - a broadcast (many recipients) is approved each time, after reading the exact text;
 *   - a single message goes without a second look only when it uses a template a person approved.
 * Sends stop at the project's monthly cap, honor opt-outs, and are metered per email and text segment.
 */

interface Payload {
  to: string;
  subject?: string;
  body: string;
}

export type Template = typeof stackTemplates.$inferSelect;
export type Batch = typeof stackBatches.$inferSelect;

const context = (projectId: string, what: string) => `stack:${projectId}:${what}`;
const addressHash = (channel: Channel, address: string) => sha256(`${channel}:${address}`);

export const MAX_RECIPIENTS = 5000;
const MAX_TEXT = 1600;
const MAX_EMAIL = 20_000;
const TEMPLATE_NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;
/** A pending message nobody approved in this long is dropped: a late order confirmation is worse than none. */
const PENDING_TTL_MS = 72 * 3600_000;

function checkContent(channel: Channel, subject: string | undefined, body: string): string[] {
  const issues: string[] = [];
  if (channel !== "sms" && channel !== "email") return ['channel must be "sms" or "email".'];
  if (!body.trim()) issues.push("The message has no text.");
  if (body.length > (channel === "sms" ? MAX_TEXT : MAX_EMAIL)) issues.push(`The message is too long (${channel === "sms" ? MAX_TEXT : MAX_EMAIL} characters at most).`);
  if (channel === "email" && (!subject?.trim() || subject.length > 200 || /[\r\n]/.test(subject))) issues.push("An email needs a one-line subject (200 characters at most).");
  return issues;
}

function requireSender(project: Project, channel: Channel) {
  if (channel === "sms" && !project.smsFrom) throw new ValidationError(["This project has no texting number yet."]);
  if (channel === "email" && !project.emailFrom) throw new ValidationError(["This project has no email sender yet."]);
}

// ── Opt-outs ─────────────────────────────────────────────────────────────────

export async function suppress(projectId: string, channel: Channel, rawAddress: string, reason: string): Promise<void> {
  const address = normalizeAddress(channel, rawAddress);
  if (!address) throw new ValidationError(["That address is not valid."]);
  await withSystem((tx) =>
    tx
      .insert(stackSuppressions)
      .values({ projectId, channel, addressHash: addressHash(channel, address), reason: reason.slice(0, 80) })
      .onConflictDoNothing(),
  );
}

export async function unsuppress(projectId: string, channel: Channel, rawAddress: string): Promise<void> {
  const address = normalizeAddress(channel, rawAddress);
  if (!address) throw new ValidationError(["That address is not valid."]);
  await withSystem((tx) =>
    tx
      .delete(stackSuppressions)
      .where(and(eq(stackSuppressions.projectId, projectId), eq(stackSuppressions.channel, channel), eq(stackSuppressions.addressHash, addressHash(channel, address)))),
  );
}

function linkSecret(): string {
  const { env } = stackDeps();
  if (env.SESSION_SECRET && env.SESSION_SECRET.length >= 32) return env.SESSION_SECRET;
  if (env.NODE_ENV === "production") throw new NotConfiguredError("SESSION_SECRET (32+ characters) is required in production");
  return "easier-insecure-development-session-secret";
}

/** The token in an email's unsubscribe link. It names the project and address, so the link needs no sign-in. */
export const unsubscribeToken = (projectId: string, address: string) => sign(JSON.stringify({ p: projectId, a: address }), linkSecret());

export function readUnsubscribeToken(token: string): { projectId: string; address: string } | undefined {
  const payload = verify(token, linkSecret());
  if (!payload) return undefined;
  try {
    const { p, a } = JSON.parse(payload) as { p?: string; a?: string };
    return typeof p === "string" && typeof a === "string" ? { projectId: p, address: a } : undefined;
  } catch {
    return undefined;
  }
}

export async function unsubscribeByToken(token: string): Promise<{ projectName: string } | undefined> {
  const t = readUnsubscribeToken(token);
  if (!t) return undefined;
  const project = await withSystem((tx) => tx.select().from(stackProjects).where(eq(stackProjects.id, t.projectId))).then((r) => r[0]);
  if (!project) return undefined;
  await suppress(project.id, "email", t.address, "unsubscribe link");
  return { projectName: project.name };
}

/** A text arriving at a project's number. STOP and its synonyms opt the sender out; START opts back in. */
export async function handleInboundText(params: { From?: string; To?: string; Body?: string }): Promise<"stop" | "start" | undefined> {
  const from = normalizePhone(params.From ?? "");
  const to = normalizePhone(params.To ?? "");
  const intent = inboundIntent(params.Body ?? "");
  if (!from || !to || !intent) return undefined;
  const projects = await withSystem((tx) => tx.select({ id: stackProjects.id }).from(stackProjects).where(eq(stackProjects.smsFrom, to)));
  for (const p of projects) {
    if (intent === "stop") await suppress(p.id, "sms", from, "STOP reply");
    else await unsuppress(p.id, "sms", from);
  }
  return projects.length ? intent : undefined;
}

// ── Templates ────────────────────────────────────────────────────────────────

/** Registers or changes a template. Any change to the wording sends it back for approval. */
export async function putTemplate(project: Project, name: string, input: { channel: Channel; subject?: string; body: string }): Promise<Template> {
  const issues = TEMPLATE_NAME.test(name) ? [] : ["A template name is lowercase letters, digits, and hyphens."];
  issues.push(...checkContent(input.channel, input.subject, input.body ?? ""));
  if (issues.length) throw new ValidationError(issues);
  const subject = input.channel === "email" ? input.subject!.trim() : null;
  return withSystem(async (tx) => {
    const [existing] = await tx
      .select()
      .from(stackTemplates)
      .where(and(eq(stackTemplates.projectId, project.id), eq(stackTemplates.name, name)));
    if (existing && existing.channel === input.channel && existing.subject === subject && existing.body === input.body) return existing;
    const values = { channel: input.channel, subject, body: input.body, status: "pending" as const, decidedBy: null, decidedAt: null, updatedAt: stackDeps().now() };
    const [row] = existing
      ? await tx.update(stackTemplates).set(values).where(eq(stackTemplates.id, existing.id)).returning()
      : await tx
          .insert(stackTemplates)
          .values({ projectId: project.id, name, ...values })
          .returning();
    return row!;
  });
}

export async function decideTemplate(actor: Actor, templateId: string, approve: boolean): Promise<void> {
  requireStackAdmin(actor);
  await withSystem(async (tx) => {
    const [row] = await tx
      .update(stackTemplates)
      .set({ status: approve ? "approved" : "rejected", decidedBy: actor.id, decidedAt: stackDeps().now() })
      .where(eq(stackTemplates.id, templateId))
      .returning({ id: stackTemplates.id });
    if (!row) throw new NotFoundError("Template not found");
  });
}

// ── Creating messages ────────────────────────────────────────────────────────

interface NewBatch {
  kind: "single" | "broadcast";
  channel: Channel;
  label: string;
  idempotencyKey?: string;
  messages: Payload[];
  approved: boolean;
}

async function createBatch(project: Project, b: NewBatch): Promise<{ batch: Batch; created: boolean }> {
  if (b.idempotencyKey !== undefined && (!b.idempotencyKey || b.idempotencyKey.length > 200)) throw new ValidationError(["idempotencyKey must be 1 to 200 characters."]);
  const rows = b.messages.map((m) => {
    const segments = b.channel === "sms" ? smsSegments(m.body) : 1;
    return { m, segments, costMicros: messageCostMicros(b.channel, m.body) };
  });
  const now = stackDeps().now();
  return withSystem(async (tx) => {
    if (b.idempotencyKey) {
      const [existing] = await tx
        .select()
        .from(stackBatches)
        .where(and(eq(stackBatches.projectId, project.id), eq(stackBatches.idempotencyKey, b.idempotencyKey)));
      if (existing) return { batch: existing, created: false };
    }
    const first = b.messages[0]!;
    const [batch] = await tx
      .insert(stackBatches)
      .values({
        projectId: project.id,
        kind: b.kind,
        channel: b.channel,
        label: b.label.slice(0, 120),
        status: b.approved ? "approved" : "pending",
        idempotencyKey: b.idempotencyKey ?? null,
        total: rows.length,
        costMicros: rows.reduce((t, r) => t + r.costMicros, 0),
        sampleEnc: sealSystem({ subject: first.subject, body: first.body }, context(project.id, "sample")),
        decidedAt: b.approved ? now : null,
        createdAt: now,
      })
      .returning();
    for (let i = 0; i < rows.length; i += 500) {
      await tx.insert(stackMessages).values(
        rows.slice(i, i + 500).map((r) => ({
          projectId: project.id,
          batchId: batch!.id,
          channel: b.channel,
          toHash: addressHash(b.channel, r.m.to),
          payloadEnc: sealSystem(r.m, context(project.id, "message")),
          status: b.approved ? ("queued" as const) : ("pending" as const),
          segments: r.segments,
          costMicros: r.costMicros,
          createdAt: now,
        })),
      );
    }
    return { batch: batch!, created: true };
  });
}

export interface SendInput {
  channel: Channel;
  to: string;
  /** Name of a registered template. With an approved template the message goes out at once. */
  template?: string;
  vars?: Record<string, string>;
  /** Without a template: the exact text, which waits for a person's approval. */
  subject?: string;
  body?: string;
  idempotencyKey?: string;
}

export interface SendResult {
  id: string;
  /** "sent", "failed", "held" (monthly cap), "suppressed" (opted out), or "pending" (waiting for approval). */
  status: string;
  error?: string;
}

/** One message to one person. */
export async function send(project: Project, input: SendInput): Promise<SendResult> {
  const to = normalizeAddress(input.channel, String(input.to ?? ""));
  if (input.channel !== "sms" && input.channel !== "email") throw new ValidationError(['channel must be "sms" or "email".']);
  if (!to) throw new ValidationError([input.channel === "sms" ? "to must be a US phone number." : "to must be an email address."]);
  requireSender(project, input.channel);

  let subject = input.subject;
  let body = input.body ?? "";
  let approved = false;
  let label = "Single message";
  if (input.template) {
    const [tpl] = await withSystem((tx) =>
      tx
        .select()
        .from(stackTemplates)
        .where(and(eq(stackTemplates.projectId, project.id), eq(stackTemplates.name, input.template!))),
    );
    if (!tpl) throw new NotFoundError(`No template named "${input.template}".`);
    if (tpl.channel !== input.channel) throw new ValidationError([`Template "${tpl.name}" is for ${tpl.channel}.`]);
    const vars = input.vars ?? {};
    const renderedBody = renderTemplate(tpl.body, vars);
    const renderedSubject = renderTemplate(tpl.subject ?? "", vars);
    const missing = [...new Set([...renderedBody.missing, ...renderedSubject.missing])];
    if (missing.length) throw new ValidationError([`Missing values for: ${missing.join(", ")}.`]);
    body = renderedBody.text;
    subject = tpl.subject ? renderedSubject.text : undefined;
    approved = tpl.status === "approved";
    label = `Template: ${tpl.name}`;
  }
  const issues = checkContent(input.channel, subject, body);
  if (issues.length) throw new ValidationError(issues);

  const { batch, created } = await createBatch(project, {
    kind: "single",
    channel: input.channel,
    label,
    idempotencyKey: input.idempotencyKey,
    messages: [{ to, subject: input.channel === "email" ? subject!.trim() : undefined, body }],
    approved,
  });
  if (created && approved) await drain({ batchId: batch.id });
  const [message] = await withSystem((tx) => tx.select().from(stackMessages).where(eq(stackMessages.batchId, batch.id)));
  return { id: batch.id, status: message!.status, error: message!.error ?? undefined };
}

export interface BroadcastInput {
  channel: Channel;
  label: string;
  subject?: string;
  /** May contain {{name}} placeholders filled from each recipient's vars. */
  body: string;
  recipients: { to: string; vars?: Record<string, string> }[];
  idempotencyKey?: string;
}

export interface BroadcastResult {
  id: string;
  status: Batch["status"];
  total: number;
  /** Recipients dropped before approval: invalid or repeated addresses, or missing placeholder values. */
  skipped: number;
  costMicros: number;
}

/** One message to many people. Always waits for a person to approve it. */
export async function createBroadcast(project: Project, input: BroadcastInput): Promise<BroadcastResult> {
  const issues = checkContent(input.channel, input.subject, input.body ?? "");
  if (!input.label?.trim()) issues.push("A broadcast needs a label the approver will recognize.");
  if (!Array.isArray(input.recipients) || input.recipients.length === 0) issues.push("A broadcast needs at least one recipient.");
  else if (input.recipients.length > MAX_RECIPIENTS) issues.push(`A broadcast can have ${MAX_RECIPIENTS} recipients at most.`);
  if (issues.length) throw new ValidationError(issues);
  requireSender(project, input.channel);
  if (input.channel === "email" && !project.postalAddress) throw new ValidationError(["Email broadcasts need the project's mailing address, which is printed in the footer."]);
  const base = input.channel === "email" ? publicBaseUrl(stackDeps().env) : undefined;
  if (input.channel === "email" && !base) throw new NotConfiguredError("APP_URL is required to build unsubscribe links.");

  const seen = new Set<string>();
  const messages: Payload[] = [];
  for (const r of input.recipients) {
    const to = normalizeAddress(input.channel, String(r?.to ?? ""));
    if (!to || seen.has(to)) continue;
    const body = renderTemplate(input.body, r.vars ?? {});
    const subject = renderTemplate(input.subject ?? "", r.vars ?? {});
    if (body.missing.length || subject.missing.length) continue;
    seen.add(to);
    if (input.channel === "sms") {
      const text = withStopLine(body.text);
      if (text.length <= MAX_TEXT) messages.push({ to, body: text });
    } else {
      const footer = `\n\n--\n${project.name}, ${project.postalAddress}\nUnsubscribe: ${base}/u/${unsubscribeToken(project.id, to)}`;
      messages.push({ to, subject: subject.text.trim(), body: body.text.trimEnd() + footer });
    }
  }
  if (!messages.length) throw new ValidationError(["No recipient had a valid address and every placeholder value."]);
  const { batch } = await createBatch(project, { kind: "broadcast", channel: input.channel, label: input.label.trim(), idempotencyKey: input.idempotencyKey, messages, approved: false });
  return { id: batch.id, status: batch.status, total: batch.total, skipped: input.recipients.length - batch.total, costMicros: batch.costMicros };
}

export async function getBatch(project: Project, batchId: string) {
  return withSystem(async (tx) => {
    const [batch] = await tx
      .select()
      .from(stackBatches)
      .where(and(eq(stackBatches.id, batchId), eq(stackBatches.projectId, project.id)));
    if (!batch) throw new NotFoundError("Message not found");
    const counts = await tx
      .select({ status: stackMessages.status, n: sql<number>`count(*)::int` })
      .from(stackMessages)
      .where(eq(stackMessages.batchId, batch.id))
      .groupBy(stackMessages.status);
    return {
      id: batch.id,
      kind: batch.kind,
      channel: batch.channel,
      label: batch.label,
      status: batch.status,
      total: batch.total,
      costMicros: batch.costMicros,
      counts: Object.fromEntries(counts.map((c) => [c.status, Number(c.n)])) as Record<string, number>,
      createdAt: batch.createdAt.toISOString(),
    };
  });
}

// ── Approval ─────────────────────────────────────────────────────────────────

export interface PendingBatch {
  id: string;
  projectId: string;
  projectName: string;
  kind: Batch["kind"];
  channel: Channel;
  label: string;
  total: number;
  costMicros: number;
  sample: { subject?: string; body: string };
  createdAt: Date;
}

export async function listPending(actor: Actor): Promise<{ batches: PendingBatch[]; templates: (Template & { projectName: string })[] }> {
  requireStackAdmin(actor);
  return withSystem(async (tx) => {
    const batches = await tx
      .select({ batch: stackBatches, projectName: stackProjects.name })
      .from(stackBatches)
      .innerJoin(stackProjects, eq(stackProjects.id, stackBatches.projectId))
      .where(eq(stackBatches.status, "pending"))
      .orderBy(asc(stackBatches.createdAt))
      .limit(100);
    const templates = await tx
      .select({ template: stackTemplates, projectName: stackProjects.name })
      .from(stackTemplates)
      .innerJoin(stackProjects, eq(stackProjects.id, stackTemplates.projectId))
      .where(eq(stackTemplates.status, "pending"))
      .orderBy(asc(stackTemplates.updatedAt));
    return {
      batches: batches.map(({ batch, projectName }) => ({
        id: batch.id,
        projectId: batch.projectId,
        projectName,
        kind: batch.kind,
        channel: batch.channel,
        label: batch.label,
        total: batch.total,
        costMicros: batch.costMicros,
        sample: openSystem<{ subject?: string; body: string }>(batch.sampleEnc, context(batch.projectId, "sample")),
        createdAt: batch.createdAt,
      })),
      templates: templates.map(({ template, projectName }) => ({ ...template, projectName })),
    };
  });
}

/** Approve or reject a waiting batch. Approval starts sending; it returns once this batch has been worked through. */
export async function decideBatch(actor: Actor, batchId: string, approve: boolean): Promise<DrainResult | undefined> {
  requireStackAdmin(actor);
  const now = stackDeps().now();
  await withSystem(async (tx) => {
    const [batch] = await tx.select().from(stackBatches).where(eq(stackBatches.id, batchId)).for("update");
    if (!batch) throw new NotFoundError("Message not found");
    if (batch.status !== "pending") throw new ValidationError([`This was already ${batch.status}.`]);
    const project = await getProject(tx, batch.projectId);
    if (approve && batch.kind === "broadcast" && batch.channel === "sms" && !withinTextingHours(now, project.timeZone))
      throw new ValidationError([`Text broadcasts go out between 8 a.m. and 9 p.m. ${project.timeZone} time. Approve it then.`]);
    await tx
      .update(stackBatches)
      .set({ status: approve ? "approved" : "rejected", decidedBy: actor.id, decidedAt: now })
      .where(eq(stackBatches.id, batch.id));
    await tx
      .update(stackMessages)
      .set({ status: approve ? "queued" : "rejected" })
      .where(and(eq(stackMessages.batchId, batch.id), eq(stackMessages.status, "pending")));
  });
  return approve ? drain({ batchId }) : undefined;
}

/** Puts messages stopped by the cap back in line, after the cap is raised or a new month starts. */
export async function releaseHeld(actor: Actor, projectId: string): Promise<DrainResult> {
  requireStackAdmin(actor);
  await withSystem((tx) =>
    tx
      .update(stackMessages)
      .set({ status: "queued", error: null })
      .where(and(eq(stackMessages.projectId, projectId), eq(stackMessages.status, "held"))),
  );
  return drain({ projectId });
}

// ── Sending ──────────────────────────────────────────────────────────────────

export interface DrainResult {
  sent: number;
  failed: number;
  held: number;
  suppressed: number;
}

/** Sends queued messages, oldest first, one at a time. Safe to run from two places at once: each message is claimed first. */
export async function drain(opts: { batchId?: string; projectId?: string; limit?: number } = {}): Promise<DrainResult> {
  const result: DrainResult = { sent: 0, failed: 0, held: 0, suppressed: 0 };
  const limit = opts.limit ?? 2000;
  const state = new Map<string, { project: Project; usedMicros: number }>();
  let handled = 0;
  while (handled < limit) {
    const claimed = await withSystem(async (tx) => {
      const rows = await tx
        .select()
        .from(stackMessages)
        .where(
          and(
            eq(stackMessages.status, "queued"),
            opts.batchId ? eq(stackMessages.batchId, opts.batchId) : undefined,
            opts.projectId ? eq(stackMessages.projectId, opts.projectId) : undefined,
          ),
        )
        .orderBy(asc(stackMessages.createdAt))
        .limit(Math.min(25, limit - handled))
        .for("update", { skipLocked: true });
      if (rows.length)
        await tx
          .update(stackMessages)
          .set({ status: "sending" })
          .where(
            inArray(
              stackMessages.id,
              rows.map((r) => r.id),
            ),
          );
      return rows;
    });
    if (!claimed.length) break;
    for (const message of claimed) {
      handled += 1;
      let s = state.get(message.projectId);
      if (!s) {
        s = await withSystem(async (tx) => {
          const project = await getProject(tx, message.projectId);
          return { project, usedMicros: (await monthUsage(tx, project.id, stackDeps().now())).commsMicros };
        });
        state.set(message.projectId, s);
      }
      const outcome = await deliver(s.project, message, s.usedMicros);
      if (outcome === "sent") s.usedMicros += message.costMicros;
      result[outcome] += 1;
    }
  }
  return result;
}

async function deliver(project: Project, message: typeof stackMessages.$inferSelect, usedMicros: number): Promise<keyof DrainResult> {
  const finish = (values: Partial<typeof stackMessages.$inferInsert>) => withSystem((tx) => tx.update(stackMessages).set(values).where(eq(stackMessages.id, message.id)));
  const [optedOut] = await withSystem((tx) =>
    tx
      .select({ reason: stackSuppressions.reason })
      .from(stackSuppressions)
      .where(and(eq(stackSuppressions.projectId, project.id), eq(stackSuppressions.channel, message.channel), eq(stackSuppressions.addressHash, message.toHash))),
  );
  if (optedOut) {
    await finish({ status: "suppressed", error: `Opted out (${optedOut.reason})` });
    return "suppressed";
  }
  if (usedMicros + message.costMicros > project.monthlyCapCents * 10_000) {
    await finish({ status: "held", error: "Monthly cap reached" });
    return "held";
  }
  const payload = openSystem<Payload>(message.payloadEnc, context(project.id, "message"));
  try {
    let providerId: string;
    if (message.channel === "sms") {
      if (!project.smsFrom) throw new ProviderError("This project has no texting number.");
      providerId = await sendSms({ from: project.smsFrom, to: payload.to, body: payload.body });
    } else {
      if (!project.emailFrom) throw new ProviderError("This project has no email sender.");
      const link = /^Unsubscribe: (\S+)$/m.exec(payload.body)?.[1];
      providerId = await sendEmail({
        from: project.emailFrom,
        to: payload.to,
        subject: payload.subject ?? "",
        text: payload.body,
        headers: link ? { "List-Unsubscribe": `<${link}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } : undefined,
      });
    }
    const now = stackDeps().now();
    await withSystem(async (tx) => {
      await tx.update(stackMessages).set({ status: "sent", providerId, sentAt: now, error: null }).where(eq(stackMessages.id, message.id));
      await tx
        .insert(stackUsage)
        .values({ projectId: project.id, kind: message.channel, quantity: message.channel === "sms" ? message.segments : 1, costMicros: message.costMicros, ref: message.id, createdAt: now });
    });
    return "sent";
  } catch (err) {
    if (!(err instanceof ProviderError) && !(err instanceof NotConfiguredError)) console.error("[stack] send failed", err);
    const text = err instanceof ProviderError || err instanceof NotConfiguredError ? err.message : "Could not reach the sender.";
    await finish({ status: "failed", error: text.slice(0, 300) });
    return "failed";
  }
}

// ── Housekeeping ─────────────────────────────────────────────────────────────

/** Drops approvals nobody answered, and marks messages stranded mid-send as failed (never re-sent: a double text is worse). */
export async function expireStale(): Promise<{ expired: number; stranded: number }> {
  const now = stackDeps().now();
  return withSystem(async (tx) => {
    const expired = await tx
      .update(stackBatches)
      .set({ status: "expired", decidedAt: now })
      .where(and(eq(stackBatches.status, "pending"), lt(stackBatches.createdAt, new Date(now.getTime() - PENDING_TTL_MS))))
      .returning({ id: stackBatches.id });
    if (expired.length)
      await tx
        .update(stackMessages)
        .set({ status: "rejected", error: "Not approved in time" })
        .where(
          and(
            eq(stackMessages.status, "pending"),
            inArray(
              stackMessages.batchId,
              expired.map((e) => e.id),
            ),
          ),
        );
    const stranded = await tx
      .update(stackMessages)
      .set({ status: "failed", error: "Interrupted while sending; not retried" })
      .where(and(eq(stackMessages.status, "sending"), lt(stackMessages.createdAt, new Date(now.getTime() - 3600_000))))
      .returning({ id: stackMessages.id });
    return { expired: expired.length, stranded: stranded.length };
  });
}

export async function recentBatches(actor: Actor, projectId: string, limit = 10) {
  requireStackAdmin(actor);
  return withSystem((tx) =>
    tx
      .select({ id: stackBatches.id, label: stackBatches.label, channel: stackBatches.channel, status: stackBatches.status, total: stackBatches.total, costMicros: stackBatches.costMicros, createdAt: stackBatches.createdAt })
      .from(stackBatches)
      .where(eq(stackBatches.projectId, projectId))
      .orderBy(desc(stackBatches.createdAt))
      .limit(limit),
  );
}

export async function listTemplates(project: Project) {
  return withSystem((tx) =>
    tx
      .select({ name: stackTemplates.name, channel: stackTemplates.channel, status: stackTemplates.status })
      .from(stackTemplates)
      .where(eq(stackTemplates.projectId, project.id))
      .orderBy(asc(stackTemplates.name)),
  );
}
