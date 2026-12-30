import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { openDeskTrialAction } from "@/app/desks/actions";
import { getProgram } from "@/programs";
import { liveDesk } from "@/programs/desks";
import { scheduleText } from "@/programs/desks/rules";
import { AccessRequest } from "@/ui/access-request";
import { Card, PageTitle, Shell } from "@/ui/components";
import { CountView } from "@/ui/count-view";
import { RulesCard } from "@/ui/desk";
import { lowerFirst } from "@/ui/desk-parts";
import { OpenDesk } from "@/ui/open-desk";
import { TimeZoneField } from "@/ui/part120-desk";
import { PriceCard } from "@/ui/price-card";
import { currentActor } from "@/ui/session";

// The feature flag and the session are read per request; without this the page is fixed at build time.
export const dynamic = "force-dynamic";

type Params = Promise<{ desk: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const def = liveDesk((await params).desk);
  return def ? { title: `${def.name} — easier.company`, description: `${def.tagline} Beta.` } : {};
}

/**
 * The public page of a desk built from a definition. Any address that is not a desk switched on
 * with DESKS_ENABLED is not found, so this page adds nothing to the site until that is set.
 */
export default async function DeskPublicPage({ params, searchParams }: { params: Params; searchParams: Promise<{ requested?: string; error?: string; open_error?: string }> }) {
  const def = liveDesk((await params).desk);
  if (!def) notFound();
  const { requested, error, open_error } = await searchParams;
  return (
    <Shell actor={await currentActor()}>
      <CountView line={def.slug} step="visit" />
      <PageTitle kicker={`${def.audience} · beta`}>{def.name}</PageTitle>
      <p className="mb-6 max-w-[68ch] text-[17px]">{def.tagline}</p>
      <OpenDesk program={def.slug} error={open_error} action={openDeskTrialAction}>
        <input type="hidden" name="desk" value={def.slug} />
        <TimeZoneField text="Time zone for dates *" />
      </OpenDesk>
      <PriceCard program={getProgram(def.slug)} />
      <Card title="What it does">
        <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
          {def.duties.map((d) => (
            <div key={d.key}>
              <dt className="font-bold">{d.name}</dt>
              <dd className="text-sm">
                {scheduleText(d.schedule)}. {d.attest ? "Signed by" : "Done by"} {lowerFirst(d.who)}.
              </dd>
            </div>
          ))}
          {def.courses.map((c) => (
            <div key={c.key}>
              <dt className="font-bold">{c.name}: training record and written test</dt>
              <dd className="text-sm">
                {c.questions.length} starter questions, and your own. Each person takes the test from a private link with no account. It is scored on our server, and counts once {lowerFirst(c.who)} certifies it.
              </dd>
            </div>
          ))}
          <div>
            <dt className="font-bold">Your own deadlines</dt>
            <dd className="text-sm">Anything else on a date: a state permit, a grant report, a renewal.</dd>
          </div>
          <div>
            <dt className="font-bold">One list of what is due</dt>
            <dd className="text-sm">Overdue, due in 30 days, due in 90 days, or never recorded, with a spreadsheet export.</dd>
          </div>
        </dl>
      </Card>
      <Card title="What it does not do">
        <ul className="list-disc space-y-1 pl-6 text-sm">
          {def.doesNot.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      </Card>
      <Card title="How your records are kept">
        <ul className="list-disc space-y-1 pl-6 text-sm">
          <li>Each organization&apos;s records are encrypted with its own key and kept apart from every other organization&apos;s.</li>
          <li>Only members of your organization can open your desk. Our staff have no access to it.</li>
          <li>The desk holds dates, names and signatures. It asks for no Social Security numbers, license numbers, medical details or test results, and refuses text that looks like a Social Security number.</li>
          <li>Nothing can be deleted from a desk, and its activity log cannot be changed.</li>
          {def.courses.length > 0 && <li>A test-taker&apos;s link opens that person&apos;s own tests only, never carries the answers, and stops working after 30 days.</li>}
        </ul>
      </Card>
      <RulesCard def={def} />
      <AccessRequest program={def.slug} requested={requested} error={error} />
    </Shell>
  );
}
