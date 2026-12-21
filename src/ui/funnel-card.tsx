import Link from "next/link";
import { formatUsdCents } from "@/core/money";
import type { FunnelReport, FunnelStep } from "@/core/services/funnel";
import { Card } from "./components";

export const FUNNEL_PERIODS = [7, 30, 90];

function Steps({ title, steps, note }: { title: string; steps: FunnelStep[]; note?: string }) {
  return (
    <div>
      <table className="data-table w-full text-sm">
        <thead>
          <tr className="text-left">
            <th className="py-2">{title}</th>
            <th className="text-right">Count</th>
            <th className="text-right">Of step before</th>
          </tr>
        </thead>
        <tbody>
          {steps.map((s, i) => {
            const before = steps[i - 1]?.count ?? 0;
            return (
              <tr key={s.label}>
                <td className="py-1.5">{s.label}</td>
                <td className="text-right tabular-nums">{s.count}</td>
                {/* A step can exceed the one before it: some people skip a step, or took it before the period. */}
                <td className="text-right tabular-nums">{before && s.count <= before ? `${Math.round((s.count / before) * 100)}%` : "—"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {note && <p className="mt-2 text-xs text-muted">{note}</p>}
    </div>
  );
}

/** From first visit to paid invoice, by product. */
export function FunnelCard({ report, days }: { report: FunnelReport; days: number }) {
  return (
    <Card title="Visit to purchase" aside={`Since ${report.since}`}>
      <p className="mb-3 flex gap-4 text-sm">
        {FUNNEL_PERIODS.map((d) =>
          d === days ? (
            <b key={d}>{d} days</b>
          ) : (
            <Link key={d} href={`/admin?days=${d}`}>
              {d} days
            </Link>
          ),
        )}
      </p>
      <div className="grid gap-8 md:grid-cols-2">
        <Steps title="All of easier.company" steps={report.site} />
        {report.lines.map((l) => (
          <Steps
            key={l.slug}
            title={l.name}
            steps={l.steps}
            note={l.paidCents === undefined ? "No purchase step: this desk has no price and no invoice yet." : `${formatUsdCents(l.paidCents)} collected.`}
          />
        ))}
      </div>
      <p className="mt-4 max-w-[80ch] text-xs text-muted">
        Each step counts what happened in the period, so the people at one step are not always the people at the step before. Visits, trials, previews, and the save step count one visitor per network
        address per day, leave out staff, and {report.countingSince ? `have been counted since ${report.countingSince}` : "have not been counted yet"}. Accounts you made for testing are included.
      </p>
    </Card>
  );
}
