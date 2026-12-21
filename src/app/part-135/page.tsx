import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { openPart135TrialAction } from "@/app/p135/actions";
import { part135Enabled } from "@/programs/part-135/service";
import { getProgram } from "@/programs";
import { AccessRequest } from "@/ui/access-request";
import { Card, PageTitle, Shell } from "@/ui/components";
import { CountView } from "@/ui/count-view";
import { OpenDesk } from "@/ui/open-desk";
import { PriceCard } from "@/ui/price-card";
import { TimeZoneField } from "@/ui/part120-desk";
import { currentActor } from "@/ui/session";

export const metadata: Metadata = {
  title: "Part 135 Currency Desk — easier.company",
  description: "Track pilot checks, recurrent training, and medicals under 14 CFR part 135. Beta.",
};

// The feature flag and the session are read per request; without this the page is fixed at build time.
export const dynamic = "force-dynamic";

const DOES: [string, string][] = [
  ["Every pilot, one board", "What is overdue, in its grace month, due in 30 days, due in 90 days, or never recorded."],
  ["Checks and training", "Knowledge tests, competency checks, instrument proficiency checks, line checks, and recurrent training, by calendar month."],
  ["Medicals", "The expiry date you enter for each pilot's certificate."],
  ["Your own items", "Anything else you track on an interval, such as hazmat training."],
];

const DOES_NOT = [
  "Replace your approved training program or operations specifications. They govern; confirm each interval against them before relying on a date.",
  "Decide whether a pilot is current. Your director of operations or chief pilot stays responsible.",
  "Give our staff access to your records.",
];

/** Public page for operators. Opens a trial desk with no account. */
export default async function Part135Page({ searchParams }: { searchParams: Promise<{ requested?: string; error?: string; open_error?: string }> }) {
  if (!part135Enabled()) notFound();
  const { requested, error, open_error } = await searchParams;
  return (
    <Shell actor={await currentActor()}>
      <CountView line="part-135" step="visit" />
      <PageTitle kicker="For operators under 14 CFR part 135 · beta">Part 135 Currency Desk</PageTitle>
      <p className="mb-6 max-w-[68ch] text-[17px]">See which checks, training, and medicals are overdue or coming due for each pilot.</p>
      <OpenDesk program="part-135" error={open_error} action={openPart135TrialAction}>
        <TimeZoneField text="Time zone for dates *" />
      </OpenDesk>
      <PriceCard program={getProgram("part-135")} />
      <Card title="What it does">
        <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
          {DOES.map(([t, d]) => (
            <div key={t}>
              <dt className="font-bold">{t}</dt>
              <dd className="text-sm">{d}</dd>
            </div>
          ))}
        </dl>
      </Card>
      <Card title="What it does not do">
        <ul className="list-disc space-y-1 pl-6 text-sm">
          {DOES_NOT.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      </Card>
      <AccessRequest program="part-135" requested={requested} error={error} />
    </Shell>
  );
}
