import Link from "next/link";
import { recordInvoiceAction, verifyCredentialAction } from "@/app/actions";
import { formatUsdCents } from "@/core/money";
import { formatDuration } from "@/core/review-time";
import { funnelReport } from "@/core/services/funnel";
import { listOrders, paymentsOpen } from "@/core/services/orders";
import { pilotMetrics } from "@/core/services/operations";
import { listReviewers } from "@/core/services/reviewers";
import { STATUSES, type Status } from "@/core/workflow";
import { Button, Card, Notice, PageTitle, Shell, StatusBadge, inputClass } from "@/ui/components";
import { FUNNEL_PERIODS, FunnelCard } from "@/ui/funnel-card";
import { requireAdmin } from "@/ui/session";
import { siteIsOpen, waitlistRequests } from "@/core/services/auth";
import { readiness } from "@/launch";

/** The pilot gate: a full Form 990 must take a reviewer under this many hours. */
const GATE_HOURS = 6;
const SIGNED = ["approved", "delivered", "filed", "accepted", "rejected"];

export default async function AdminPage({ searchParams }: { searchParams: Promise<{ error?: string; days?: string }> }) {
  const actor = await requireAdmin();
  const { error, days: asked } = await searchParams;
  const days = FUNNEL_PERIODS.find((d) => String(d) === asked) ?? 30;
  const [m, reviewers, funnel, tankRequests, orders] = await Promise.all([
    pilotMetrics(actor),
    listReviewers(actor),
    funnelReport(actor, days),
    waitlistRequests(actor, "fuel_tanks"),
    listOrders(actor),
  ]);
  const paidOrders = orders.filter((o) => o.status === "paid");
  const who = new Map(reviewers.map((r) => [r.id, r.name ?? r.email]));
  const full990 = m.signed.find((s) => s.tier === "Form 990");
  const pledgeAccrued = m.rows.filter((r) => SIGNED.includes(r.status)).reduce((t, r) => t + r.pledgeCents, 0);
  const today = new Date().toISOString().slice(0, 10);
  const launch = readiness();
  const open = siteIsOpen();

  return (
    <Shell actor={actor}>
      <PageTitle kicker="Pilot operations">Admin</PageTitle>
      <Notice error={error} />

      <Card
        title="Launch readiness"
        aside={open ? "Open to the public" : "Invitation only"}
      >
        <p className="mb-3 text-sm">
          {launch.blockers.length
            ? `${launch.blockers.length} item(s) must be fixed before SITE_ACCESS=open; a production build refuses to open until they are.`
            : open
              ? "No blocking items."
              : "No blocking items. Set SITE_ACCESS=open and redeploy to open sign-up to the public."}
        </p>
        <table className="data-table w-full text-sm">
          <thead>
            <tr className="text-left">
              <th>Check</th>
              <th>Status</th>
              <th>Detail</th>
            </tr>
          </thead>
          <tbody>
            {launch.checks.map((c) => (
              <tr key={c.id}>
                <td className="font-bold">{c.label}</td>
                <td className={c.ok ? "text-ok" : c.blocking ? "font-bold text-danger" : "text-warn"}>
                  {c.ok ? "Ready" : c.blocking ? "Blocks launch" : "Open item"}
                </td>
                <td>{c.detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <FunnelCard report={funnel} days={days} />

      <Card
        title="Online payments"
        aside={paymentsOpen() ? `${paidOrders.length} paid, ${formatUsdCents(paidOrders.reduce((t, o) => t + o.amountCents, 0))}` : "Not connected"}
      >
        {!paymentsOpen() && <p className="mb-3 text-sm">Easier Pay is not connected, so the order pages under /pay answer Not found. See Online payments under Launch readiness.</p>}
        {orders.length ? (
          <div className="overflow-x-auto">
            <table className="data-table w-full text-sm">
              <thead>
                <tr className="text-left">
                  <th>Started</th>
                  <th>Order</th>
                  <th>For</th>
                  <th>Company</th>
                  <th>Contact</th>
                  <th className="text-right">Amount</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((o) => (
                  <tr key={o.id}>
                    <td className="tabular-nums">{o.createdAt.toISOString().slice(0, 10)}</td>
                    <td className="font-mono">{o.reference}</td>
                    <td>
                      {o.offer.name}, {o.headcount} {o.offer.counted}
                    </td>
                    <td className="font-bold">{o.company}</td>
                    <td>
                      {o.contactName}, <a href={`mailto:${o.email}`}>{o.email}</a>
                    </td>
                    <td className="text-right tabular-nums">{formatUsdCents(o.amountCents)}</td>
                    <td className={o.status === "paid" ? "font-bold text-ok" : "text-warn"}>{o.paidAt ? `Paid ${o.paidAt.toISOString().slice(0, 10)}` : "Not paid"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-muted">No orders yet.</p>
        )}
        <p className="mt-3 max-w-[72ch] text-xs text-muted">Orders started at /pay. An order that is not paid is removed after 30 days. Refunds are made in Stripe and do not show here.</p>
      </Card>

      <Card title="Fuel tank requests" aside={`${tankRequests.length} so far`}>
        {tankRequests.length ? (
          <ul className="space-y-1 text-sm">
            {tankRequests.map((r) => (
              <li key={r.email}>
                <a href={`mailto:${r.email}`}>{r.email}</a> <span className="text-muted">{r.createdAt.toISOString().slice(0, 10)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">No one has asked to be contacted yet.</p>
        )}
      </Card>

      <Card title="Pilot gate">
        <dl className="grid gap-4 text-sm sm:grid-cols-4">
          <div>
            <dt className="text-muted">Full 990, mean reviewer hours</dt>
            <dd className={`text-2xl font-bold tabular-nums ${full990 && full990.meanHours > GATE_HOURS ? "text-danger" : ""}`}>
              {full990 ? full990.meanHours : "—"}
            </dd>
            <dd className="text-xs text-muted">
              Target under {GATE_HOURS}. {full990 ? `${full990.count} signed, max ${full990.maxHours} h.` : "None signed yet."}
            </dd>
          </div>
          <div>
            <dt className="text-muted">IRS accepted / rejected</dt>
            <dd className="text-2xl font-bold tabular-nums">
              {m.accepted} / {m.rejected}
            </dd>
          </div>
          <div>
            <dt className="text-muted">Invoiced / paid</dt>
            <dd className="text-2xl font-bold tabular-nums">{formatUsdCents(m.invoicedCents)}</dd>
            <dd className="text-xs text-muted">{formatUsdCents(m.paidCents)} paid</dd>
          </div>
          <div>
            <dt className="text-muted">Labor Pledge accrued</dt>
            <dd className="text-2xl font-bold tabular-nums">{formatUsdCents(pledgeAccrued)}</dd>
            <dd className="text-xs text-muted">On signed work; payable when the recipient fund is chosen.</dd>
          </div>
        </dl>
        {m.signed.length > 0 && (
          <table className="data-table mt-4 w-full text-sm">
            <thead>
              <tr className="text-left">
                <th className="py-2">Form</th>
                <th className="text-right">Signed</th>
                <th className="text-right">Mean hours</th>
                <th className="text-right">Max hours</th>
              </tr>
            </thead>
            <tbody>
              {m.signed.map((s) => (
                <tr key={s.tier}>
                  <td className="py-1.5">{s.tier}</td>
                  <td className="text-right tabular-nums">{s.count}</td>
                  <td className="text-right tabular-nums">{s.meanHours}</td>
                  <td className="text-right tabular-nums">{s.maxHours}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <Card title="Engagements">
        {m.rows.length ? (
          <div className="overflow-x-auto">
            <table className="data-table w-full text-sm">
              <thead>
                <tr className="text-left">
                  <th className="py-2">Client</th>
                  <th>Form</th>
                  <th>Reviewer</th>
                  <th className="text-right">Time</th>
                  <th className="text-right">Fee</th>
                  <th>E-file</th>
                  <th>Invoice</th>
                  <th className="text-right">Status</th>
                </tr>
              </thead>
              <tbody>
                {m.rows.map((r) => (
                  <tr key={r.id} className="border-b border-line/60 align-top">
                    <td className="py-2">
                      <Link href={`/review/${r.id}`} className="font-bold">
                        {r.orgName}
                      </Link>
                      <div className="text-xs text-muted">{r.period}</div>
                    </td>
                    <td>{r.formType}</td>
                    <td>{r.assignedReviewerId ? who.get(r.assignedReviewerId) ?? "—" : "Unassigned"}</td>
                    <td className="text-right tabular-nums">
                      {formatDuration(r.reviewSeconds)}
                      {r.timerRunning && " ●"}
                    </td>
                    <td className="text-right tabular-nums">{formatUsdCents(r.feeCents)}</td>
                    <td className="font-mono text-xs">{r.submissionId ?? "—"}</td>
                    <td>
                      {r.invoice && (
                        <p className="text-xs">
                          {formatUsdCents(r.invoice.amountCents)} issued {r.invoice.issuedOn}
                          {r.invoice.paidOn ? `, paid ${r.invoice.paidOn}` : ", unpaid"}
                        </p>
                      )}
                      <details className="text-xs">
                        <summary className="cursor-pointer">{r.invoice ? "Update" : "Record invoice"}</summary>
                        <form action={recordInvoiceAction} className="mt-2 space-y-1">
                          <input type="hidden" name="engagementId" value={r.id} />
                          <input
                            name="amount"
                            required
                            defaultValue={((r.invoice?.amountCents ?? r.feeCents) / 100).toFixed(2)}
                            aria-label="Amount in dollars"
                            className={`${inputClass} py-1`}
                          />
                          <input name="issuedOn" type="date" required defaultValue={r.invoice?.issuedOn ?? today} aria-label="Issued on" className={`${inputClass} py-1`} />
                          <input name="paidOn" type="date" defaultValue={r.invoice?.paidOn ?? ""} aria-label="Paid on" className={`${inputClass} py-1`} />
                          <input name="reference" placeholder="Reference" defaultValue={r.invoice?.reference ?? ""} className={`${inputClass} py-1`} />
                          <Button type="submit" variant="quiet">
                            Save invoice
                          </Button>
                        </form>
                      </details>
                    </td>
                    <td className="text-right">
                      <StatusBadge status={r.status as Status} label={STATUSES[r.status as Status].label} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-muted">No submitted engagements yet.</p>
        )}
      </Card>

      <Card title="Reviewers">
        <p className="mb-3 text-xs text-muted">
          Check each credential with the issuing body before verifying: the IRS enrolled agent and PTIN records for an EA, the
          state board of accountancy for a CPA. Only verified reviewers can sign. You cannot verify your own credential.
        </p>
        <div className="overflow-x-auto">
          <table className="data-table w-full text-sm">
            <thead>
              <tr className="text-left">
                <th className="py-2">Reviewer</th>
                <th>Credential</th>
                <th>PTIN</th>
                <th>EFIN</th>
                <th>Verified</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {reviewers.map((r) => (
                <tr key={r.id} className="border-b border-line/60">
                  <td className="py-2">
                    {r.name ?? "—"}
                    <div className="text-xs text-muted">{r.email}</div>
                  </td>
                  <td>
                    {r.credentialType ? `${r.credentialType} ${r.credentialNumber} (${r.credentialJurisdiction})` : "Not submitted"}
                  </td>
                  <td className="font-mono text-xs">{r.ptin ?? "—"}</td>
                  <td className="font-mono text-xs">{r.efin ?? "—"}</td>
                  <td>{r.verifiedAt ? r.verifiedAt.toISOString().slice(0, 10) : "No"}</td>
                  <td>
                    {r.credentialType && r.id !== actor.id && (
                      <form action={verifyCredentialAction}>
                        <input type="hidden" name="reviewerId" value={r.id} />
                        <input type="hidden" name="verified" value={r.verifiedAt ? "no" : "yes"} />
                        <input type="hidden" name="submittedAt" value={r.submittedAt?.toISOString() ?? ""} />
                        <Button type="submit" variant={r.verifiedAt ? "danger" : "primary"}>
                          {r.verifiedAt ? "Revoke" : "Verify"}
                        </Button>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </Shell>
  );
}
