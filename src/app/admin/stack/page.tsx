import Link from "next/link";
import { cookies } from "next/headers";
import { formatUsdCents } from "@/core/money";
import { withSystem } from "@/core/db/client";
import { publicBaseUrl } from "@/core/launch";
import { listPending, recentBatches } from "@/stack/comms";
import { getDatabase } from "@/stack/data";
import { recentCheckouts } from "@/stack/pay";
import { listKeys, listProjects, monthUsage } from "@/stack/projects";
import { commsMode, dataConfigured, payConfigured } from "@/stack/providers";
import { formatMicros } from "@/stack/text";
import { Button, Card, Notice, PageTitle, Shell, inputClass } from "@/ui/components";
import { requireAdmin } from "@/ui/session";
import {
  createDatabaseAction,
  createKeyAction,
  createProjectAction,
  decideBatchAction,
  decideTemplateAction,
  releaseHeldAction,
  revokeKeyAction,
  updateProjectAction,
} from "./actions";

/** Approving a broadcast sends it before the page reloads. */
export const maxDuration = 300;

const has = (v: string | undefined) => !!v?.trim();

function Field({ label, name, value, placeholder, hint }: { label: string; name: string; value?: string | null; placeholder?: string; hint?: string }) {
  return (
    <label className="block text-sm">
      <span className="font-bold">{label}</span>
      <input name={name} defaultValue={value ?? ""} placeholder={placeholder} className={`${inputClass} mt-1 w-full`} />
      {hint && <span className="mt-1 block text-[12px] text-muted">{hint}</span>}
    </label>
  );
}

export default async function StackAdminPage({ searchParams }: { searchParams: Promise<{ error?: string; done?: string }> }) {
  const actor = await requireAdmin();
  const { error, done } = await searchParams;
  const newKey = (await cookies()).get("stack_new_key")?.value;
  const [projects, pending] = await Promise.all([listProjects(actor), listPending(actor)]);
  const now = new Date();
  const details = await Promise.all(
    projects.map(async (p) => ({
      project: p,
      usage: await withSystem((tx) => monthUsage(tx, p.id, now)),
      keys: await listKeys(actor, p.id),
      database: !!(await getDatabase(p)),
      batches: await recentBatches(actor, p.id, 8),
      checkouts: await recentCheckouts(actor, p.id, 8),
    })),
  );
  const base = publicBaseUrl() ?? "";
  const vendors = [
    { name: "Texting (Twilio)", ok: commsMode("sms") === "live", detail: commsMode("sms") === "log" ? "Texts print to the server log." : "Set TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN. Each number's incoming-message webhook is " + `${base}/api/stack/v1/comms/twilio/inbound.` },
    { name: "Email (Resend)", ok: commsMode("email") === "live", detail: commsMode("email") === "log" ? "Email prints to the server log." : "Set RESEND_API_KEY and verify each project's sending domain." },
    { name: "Payments (Stripe)", ok: payConfigured(), detail: "Set STRIPE_SECRET_KEY." },
    { name: "Stripe webhook", ok: has(process.env.STRIPE_WEBHOOK_SECRET), detail: `Set STRIPE_WEBHOOK_SECRET. The endpoint is ${base}/api/stack/v1/pay/stripe/webhook (checkout.session.completed, async_payment_succeeded, expired).` },
    { name: "Databases (Neon)", ok: dataConfigured(), detail: "Set NEON_API_KEY (and NEON_ORG_ID for an organization account)." },
    { name: "Daily upkeep", ok: (process.env.CRON_SECRET ?? "").length >= 16, detail: "Set CRON_SECRET (16 or more characters) so the daily job can run." },
  ];

  return (
    <Shell actor={actor}>
      <PageTitle kicker={<Link href="/admin">Admin</Link>}>Easier Stack</PageTitle>
      <Notice error={error} success={done} />
      {newKey && (
        <Card title="New project key" aside="Shown for two minutes">
          <p className="mb-2 text-sm">Put this in the app&apos;s host as EASIER_API_KEY. Only its fingerprint is stored here.</p>
          <code className="block break-all border-2 p-3 text-sm">{newKey}</code>
        </Card>
      )}

      <Card title="Waiting for approval" aside={`${pending.batches.length + pending.templates.length} item(s)`}>
        {pending.batches.length + pending.templates.length === 0 && <p className="text-sm">Nothing is waiting.</p>}
        {pending.templates.map((t) => (
          <div key={t.id} className="mb-4 border-b-2 pb-4 text-sm last:mb-0 last:border-b-0 last:pb-0">
            <p className="font-bold">
              {t.projectName}: template &ldquo;{t.name}&rdquo; ({t.channel === "sms" ? "text" : "email"})
            </p>
            <p className="mb-2 text-[12px] text-muted">Approve once. Messages that use this wording then go out without a second approval; any change to the wording comes back here.</p>
            {t.subject && <p className="mb-1">Subject: {t.subject}</p>}
            <pre className="mb-3 whitespace-pre-wrap border-2 p-3 font-sans">{t.body}</pre>
            <form action={decideTemplateAction} className="flex gap-2">
              <input type="hidden" name="templateId" value={t.id} />
              <Button name="decision" value="approve">Approve</Button>
              <Button name="decision" value="reject" variant="quiet">Reject</Button>
            </form>
          </div>
        ))}
        {pending.batches.map((b) => (
          <div key={b.id} className="mb-4 border-b-2 pb-4 text-sm last:mb-0 last:border-b-0 last:pb-0">
            <p className="font-bold">
              {b.projectName}: {b.label}
            </p>
            <p className="mb-2 text-[12px] text-muted">
              {b.channel === "sms" ? "Text" : "Email"} to {b.total} {b.total === 1 ? "person" : "people"}, about {formatMicros(b.costMicros)}. Requested {b.createdAt.toISOString().slice(0, 16).replace("T", " ")} UTC.
              {b.total > 1 && " The first message is shown; names and other details differ per person."}
            </p>
            {b.sample.subject && <p className="mb-1">Subject: {b.sample.subject}</p>}
            <pre className="mb-3 whitespace-pre-wrap border-2 p-3 font-sans">{b.sample.body}</pre>
            <form action={decideBatchAction} className="flex gap-2">
              <input type="hidden" name="batchId" value={b.id} />
              <Button name="decision" value="approve">Approve and send</Button>
              <Button name="decision" value="reject" variant="quiet">Reject</Button>
            </form>
          </div>
        ))}
      </Card>

      {details.map(({ project: p, usage, keys, database, batches, checkouts }) => (
        <Card key={p.id} title={p.name} aside={p.slug}>
          <p className="mb-4 text-sm">
            This month: {formatMicros(usage.commsMicros)} of {formatUsdCents(p.monthlyCapCents)} cap ({usage.emails} emails, {usage.textSegments} text segments). Easier Pay fees: {formatMicros(usage.payFeeMicros)}.
          </p>
          <form action={updateProjectAction} className="mb-6 grid gap-3 sm:grid-cols-2">
            <input type="hidden" name="projectId" value={p.id} />
            <Field label="Name" name="name" value={p.name} />
            <Field label="Monthly cap for email and texting ($)" name="monthlyCap" value={(p.monthlyCapCents / 100).toFixed(2)} hint="Sending stops at the cap until you raise it or the month ends." />
            <Field label="Texting number" name="smsFrom" value={p.smsFrom} placeholder="+18085550100" hint="A number on the Stack carrier account." />
            <Field label="Email sender" name="emailFrom" value={p.emailFrom} placeholder="Cafe <orders@example.com>" hint="The domain must be verified with the Stack sender." />
            <Field label="Mailing address" name="postalAddress" value={p.postalAddress} hint="Printed in the footer of every email broadcast." />
            <Field label="Time zone" name="timeZone" value={p.timeZone} hint="Text broadcasts start only between 8 a.m. and 9 p.m. here." />
            <Field label="Payment webhook address" name="webhookUrl" value={p.webhookUrl} placeholder="https://example.com/api/pay-webhook" hint="Called when a checkout is paid or expires." />
            <Field label="Own Stripe account" name="stripeAccount" value={p.stripeAccount} placeholder="acct_..." hint="Blank: charges run on the Stack Stripe account." />
            <div>
              <Button>Save settings</Button>
            </div>
          </form>

          <h3 className="mb-2 text-[13px] font-bold uppercase tracking-wider">Keys</h3>
          <table className="data-table mb-3 w-full text-sm">
            <tbody>
              {keys.map((k) => (
                <tr key={k.id}>
                  <td className="font-mono">{k.hint}</td>
                  <td>Created {k.createdAt.toISOString().slice(0, 10)}</td>
                  <td>
                    {k.revokedAt ? (
                      "Revoked"
                    ) : (
                      <form action={revokeKeyAction}>
                        <input type="hidden" name="keyId" value={k.id} />
                        <Button variant="quiet">Revoke</Button>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
              {keys.length === 0 && (
                <tr>
                  <td>No keys yet.</td>
                </tr>
              )}
            </tbody>
          </table>
          <div className="mb-6 flex flex-wrap gap-2">
            <form action={createKeyAction}>
              <input type="hidden" name="projectId" value={p.id} />
              <Button variant="quiet">Create key</Button>
            </form>
            {!database && (
              <form action={createDatabaseAction}>
                <input type="hidden" name="projectId" value={p.id} />
                <Button variant="quiet">Create database</Button>
              </form>
            )}
            <form action={releaseHeldAction}>
              <input type="hidden" name="projectId" value={p.id} />
              <Button variant="quiet">Send messages held at the cap</Button>
            </form>
          </div>
          <p className="mb-4 text-sm">Database: {database ? "created. The app reads the connection string with its key." : "none yet."}</p>

          <h3 className="mb-2 text-[13px] font-bold uppercase tracking-wider">Recent messages</h3>
          <table className="data-table mb-6 w-full text-sm">
            <tbody>
              {batches.map((b) => (
                <tr key={b.id}>
                  <td>{b.createdAt.toISOString().slice(0, 10)}</td>
                  <td>{b.label}</td>
                  <td>{b.channel === "sms" ? "Text" : "Email"}</td>
                  <td>{b.total}</td>
                  <td>{b.status}</td>
                </tr>
              ))}
              {batches.length === 0 && (
                <tr>
                  <td>None.</td>
                </tr>
              )}
            </tbody>
          </table>

          <h3 className="mb-2 text-[13px] font-bold uppercase tracking-wider">Recent checkouts</h3>
          <table className="data-table w-full text-sm">
            <tbody>
              {checkouts.map((c) => (
                <tr key={c.id}>
                  <td>{c.createdAt.toISOString().slice(0, 10)}</td>
                  <td className="break-all">{c.reference}</td>
                  <td>{formatUsdCents(c.amountCents)}</td>
                  <td>{c.status}</td>
                </tr>
              ))}
              {checkouts.length === 0 && (
                <tr>
                  <td>None.</td>
                </tr>
              )}
            </tbody>
          </table>
        </Card>
      ))}

      <Card title="New project">
        <form action={createProjectAction} className="grid gap-3 sm:grid-cols-3">
          <Field label="Name" name="name" placeholder="Kalihi Valley Station" />
          <Field label="Short name" name="slug" placeholder="kalihi-valley-station" hint="Lowercase letters, digits, hyphens." />
          <div className="self-end">
            <Button>Create project</Button>
          </div>
        </form>
      </Card>

      <Card title="Vendor accounts" aside="One Stack account each; projects never see these keys">
        <table className="data-table w-full text-sm">
          <tbody>
            {vendors.map((v) => (
              <tr key={v.name}>
                <td className="font-bold">{v.name}</td>
                <td className={`whitespace-nowrap ${v.ok ? "text-ok" : "text-warn"}`}>{v.ok ? "Ready" : v.detail.includes("server log") ? "Test mode" : "Not set up"}</td>
                <td>{v.ok ? "" : v.detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </Shell>
  );
}
