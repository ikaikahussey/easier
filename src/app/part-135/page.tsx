import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { openPart135TrialAction } from "@/app/p135/actions";
import { part135Enabled } from "@/programs/part-135/service";
import { getProgram } from "@/programs";
import { AccessRequest } from "@/ui/access-request";
import { Card, PageTitle, Shell } from "@/ui/components";
import { CountView } from "@/ui/count-view";
import { OpenDesk } from "@/ui/open-desk";
import { Cited } from "@/ui/part135-parts";
import { PriceCard } from "@/ui/price-card";
import { TimeZoneField } from "@/ui/part120-desk";
import { currentActor } from "@/ui/session";

export const metadata: Metadata = {
  title: "Part 135 Currency Desk — easier.company",
  description: "Give the written knowledge test, record flight checks, and track training and medicals under 14 CFR part 135. Beta.",
};

// The feature flag and the session are read per request; without this the page is fixed at build time.
export const dynamic = "force-dynamic";

const DOES: [string, string][] = [
  ["A page for each pilot", "What to do next, step by step, for you and for the pilot. Send the pilot a private link; they need no account."],
  ["The knowledge test", "The written part of the §135.293(a) test, scored in the app. Add questions on your own aircraft and manual. Your check pilot reviews and certifies it."],
  ["Flight check forms", "Your check pilot records a competency check (§135.293(b)), instrument proficiency check (§135.297) or line check (§135.299), and the next due date is worked out."],
  ["Credit for outside training", "A pilot submits training or a new medical certificate. You decide whether to credit it, within what §135.324 allows."],
  ["Every pilot, one board", "What is overdue, in its grace month, due in 30 days, due in 90 days, or never recorded."],
  ["Checks and training", "Knowledge tests, competency checks, instrument proficiency checks, line checks, and recurrent training, by calendar month."],
  ["Medicals", "The expiry date, worked out from the class and examination date (§61.23)."],
  ["Your own items", "Anything else you track on an interval, such as hazmat training."],
];

const DOES_NOT = [
  "Replace your check pilot. The rules require an authorized check pilot, or the FAA, to give each test and check (§135.293).",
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
      <p className="mb-6 max-w-[68ch] text-[17px]">Give the written knowledge test, record flight checks, and see what each pilot has to do next.</p>
      <OpenDesk program="part-135" error={open_error} action={openPart135TrialAction}>
        <TimeZoneField text="Time zone for dates *" />
      </OpenDesk>
      <PriceCard program={getProgram("part-135")} />
      <Card title="What it does">
        <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
          {DOES.map(([t, d]) => (
            <div key={t}>
              <dt className="font-bold">{t}</dt>
              <dd className="text-sm">
                <Cited text={d} />
              </dd>
            </div>
          ))}
        </dl>
      </Card>
      <Card title="What it does not do">
        <ul className="list-disc space-y-1 pl-6 text-sm">
          {DOES_NOT.map((t) => (
            <li key={t}>
              <Cited text={t} />
            </li>
          ))}
        </ul>
      </Card>
      <AccessRequest program="part-135" requested={requested} error={error} />
    </Shell>
  );
}
