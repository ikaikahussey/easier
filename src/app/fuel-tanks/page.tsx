import type { Metadata } from "next";
import { requestFuelTankHelpAction } from "@/app/actions";
import { liveDesk } from "@/programs/desks";
import { FUEL_TANKS } from "@/programs/fuel-tanks/self-check";
import { Button, Card, inputClass, Notice, PageTitle, Shell } from "@/ui/components";
import { CountView } from "@/ui/count-view";
import { currentActor } from "@/ui/session";
import { TankSelfCheck } from "@/ui/tank-self-check";

export const metadata: Metadata = {
  title: "Fuel tank compliance self-check — easier.company",
  description: "Ten questions for gas stations and other owners of underground fuel tanks, based on the federal rules in 40 CFR part 280.",
};

const WOULD: [string, string][] = [
  ["Due dates", "Monthly and yearly walkthroughs, equipment tests, and operator training on one calendar for every site, with reminders."],
  ["Records", "Test reports, walkthrough logs, and training certificates filed by site and checked for missing items."],
  ["Scheduling", "Booking your testing contractor before a test is due, and chasing the report afterward."],
  ["Inspection file", "One file per site, ready when the state asks for it."],
];

/**
 * A demand test: a free self-check and a request form for a service that does not exist yet.
 * The page says so. Not linked from the home page.
 */
export default async function FuelTanksPage({ searchParams }: { searchParams: Promise<{ requested?: string; error?: string }> }) {
  const actor = await currentActor();
  const { requested, error } = await searchParams;
  // The self-serve desk exists once it is switched on; the managed service below still does not.
  const tankDesk = liveDesk("tank-inspections");
  return (
    <Shell actor={actor}>
      <CountView line={FUEL_TANKS.slug} step="visit" />
      <PageTitle kicker="For gas stations and other owners of underground fuel tanks">Is your tank paperwork ready for an inspection?</PageTitle>
      <p className="mb-6 max-w-[68ch] text-[17px]">
        Answer ten questions about one site and see which federal requirements need attention. It is free and needs no account.
      </p>
      <TankSelfCheck />
      {tankDesk && (
        <Card title="Keep the record yourself, today">
          <p className="max-w-[72ch] text-sm">
            The <a className="font-bold underline" href={`/${tankDesk.slug}`}>{tankDesk.name}</a> is open now, in beta and free. It records each
            site&rsquo;s walkthroughs and equipment tests with who signed them, and gives Class C operators a written test. You keep the record; we do
            none of the work below.
          </p>
        </Card>
      )}
      <Card title="A service we are considering">
        <p className="mb-4 max-w-[72ch] text-sm">
          <b>This service is not available yet.</b> We are asking owners whether they would hand this work to us before we build it. It would cover:
        </p>
        <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
          {WOULD.map(([t, d]) => (
            <div key={t}>
              <dt className="font-bold">{t}</dt>
              <dd className="text-sm">{d}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 max-w-[72ch] text-sm">
          Someone at your site would still do the walkthroughs, and a qualified contractor would still do the testing. You would stay responsible for compliance.
        </p>
      </Card>
      <section id="contact" className="mx-auto max-w-xl scroll-mt-6">
        <Notice error={requested ? undefined : error} success={requested ? "Request received. We will email you." : undefined} />
        <Card title="Would you use this?">
          <p className="mb-4 text-sm">Leave your work email and we will write to ask what you would want taken off your hands. Asking does not commit you to anything.</p>
          <form action={requestFuelTankHelpAction} className="space-y-4">
            <label className="block">
              <span className="mb-1 block text-sm font-bold">Work email</span>
              <input name="email" type="email" required autoComplete="email" className={inputClass} />
            </label>
            <Button type="submit">Contact me</Button>
          </form>
        </Card>
      </section>
    </Shell>
  );
}
