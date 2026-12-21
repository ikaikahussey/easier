import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { openPart120TrialAction } from "@/app/p120/actions";
import { part120Enabled } from "@/programs/part-120/service";
import { getProgram } from "@/programs";
import { AccessRequest } from "@/ui/access-request";
import { Card, PageTitle, Shell } from "@/ui/components";
import { CountView } from "@/ui/count-view";
import { OpenDesk } from "@/ui/open-desk";
import { PriceCard } from "@/ui/price-card";
import { OperationField, TimeZoneField } from "@/ui/part120-desk";
import { currentActor } from "@/ui/session";

export const metadata: Metadata = {
  title: "Part 120 Compliance Desk — easier.company",
  description: "A compliance desk for FAA drug and alcohol testing programs under 14 CFR part 120. Beta.",
};

// The feature flag and the session are read per request; without this the page is fixed at build time.
export const dynamic = "force-dynamic";

const DOES: [string, string][] = [
  ["Clearance before duty", "No one is assigned to a safety-sensitive function until the verified negative pre-employment result, written consent, and prior-employer request are on file."],
  ["Random draws", "A quarterly draw from the people on duty, with progress against the FAA's annual minimum rates."],
  ["Event clocks", "After an accident or a reasonable-cause determination, the time limits for alcohol and drug tests, and a record when a test could not be given."],
  ["Reports due", "The two-working-day reports to the Federal Air Surgeon and the FAA, tracked until sent."],
  ["Records", "An index of every record with the earliest date it may be discarded and the rule behind that date."],
  ["Contractors", "Coverage for anyone who performs safety-sensitive work by contract."],
  ["Self-audit", "A checklist scored from your own records each time you open it."],
  ["Annual report", "Draft counts for the DOT form, and whether you are required to file."],
];

const DOES_NOT = [
  "Replace your consortium or third-party administrator, medical review officer, collector, or substance abuse professional.",
  "Act as your designated employer representative. That role stays with you.",
  "Make any determination. It records what you enter and applies fixed rules.",
  "Give our staff access to your records. Each record is encrypted with your organization's key.",
];

/** Public page for operators. Opens a trial desk with no account. No guarantee: the desk is in beta. */
export default async function Part120Page({ searchParams }: { searchParams: Promise<{ requested?: string; error?: string; open_error?: string }> }) {
  if (!part120Enabled()) notFound();
  const actor = await currentActor();
  const { requested, error, open_error } = await searchParams;
  return (
    <Shell actor={actor}>
      <CountView line="part-120" step="visit" />
      <PageTitle kicker="For Part 135 operators, air tour operators, and Part 145 repair stations · beta">Part 120 Compliance Desk</PageTitle>
      <p className="mb-6 max-w-[68ch] text-[17px]">
        Know where your FAA drug and alcohol testing program stands before an inspector asks. The desk works alongside your consortium or third-party administrator and keeps the
        employer&apos;s side of 14 CFR part 120 in one place.
      </p>
      <OpenDesk program="part-120" error={open_error} action={openPart120TrialAction}>
        <OperationField />
        <TimeZoneField />
      </OpenDesk>
      <PriceCard program={getProgram("part-120")} />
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
      <AccessRequest program="part-120" requested={requested} error={error} />
    </Shell>
  );
}
