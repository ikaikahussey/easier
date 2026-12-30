import Link from "next/link";
import type { ReactNode } from "react";
import { siteIsOpen } from "@/core/services/auth";
import { isStaff, type Actor } from "@/core/services/context";
import { listOrganizations } from "@/core/services/organizations";
import { COMPANY_MAX, TRIAL_DAYS } from "@/core/services/trials";
import type { ProgramDefinition } from "@/programs";
import { BETA_BILLING, priceSummary } from "@/programs/pricing";
import { Button, buttonClass, Card, inputClass, Notice, PageTitle, Shell } from "./components";
import { CountView } from "./count-view";
import { TRIAL_ORG } from "./trial";

/** Shown above every trial desk: what is and is not kept, the way to keep it, and the company it is for. */
export const TrialBanner = ({ program, company, view, action }: { program: string; company?: string; view?: string; action: (fd: FormData) => Promise<void> }) => (
  <div role="note" className="no-print mb-6 flex flex-wrap items-center justify-between gap-4 border-l-8 border-warn bg-accent-soft px-4 py-3 text-sm">
    <span className="max-w-[72ch]">
      <b>Trial desk, no account.</b> It is kept for {TRIAL_DAYS} days and opens only in this browser. It is not a compliance record until you save it to your organization. Use initials or made-up names if
      you are only looking around.
    </span>
    <Link href={`/${program}/save`} className={buttonClass("primary")}>
      Save this desk
    </Link>
    <form action={action} className="flex w-full flex-wrap items-end gap-3">
      <input type="hidden" name="op" value="company" />
      <input type="hidden" name="orgId" value={TRIAL_ORG} />
      <input type="hidden" name="desk" value={program} />
      {view && <input type="hidden" name="view" value={view} />}
      <label className="block w-full sm:w-80">
        <span className="mb-1 block font-medium">Company</span>
        <input name="company" required maxLength={COMPANY_MAX} defaultValue={company} autoComplete="organization" className={inputClass} />
      </label>
      <Button type="submit" variant="quiet">
        {company ? "Change company" : "Set company"}
      </Button>
    </form>
  </div>
);

/**
 * The point where a trial needs an account. Walks the visitor through whatever stands between
 * them and saving; `children` are the program's own enrollment fields.
 */
export async function SaveTrial({
  program,
  actor,
  company,
  error,
  action,
  children,
}: {
  program: ProgramDefinition;
  actor?: Actor;
  /** The company entered on the trial desk. */
  company?: string;
  error?: string;
  action: (fd: FormData) => Promise<void>;
  children?: ReactNode;
}) {
  const page = (body: ReactNode) => (
    <Shell actor={actor}>
      <CountView line={program.slug} step="save" />
      <Notice error={error} />
      <PageTitle kicker={program.name}>Save your desk</PageTitle>
      {body}
      <p className="mb-3 max-w-[72ch] text-sm">
        {priceSummary(program.pricing)} <Link href={`/${program.slug}`}>All prices</Link>. {program.status === "beta" && BETA_BILLING}
      </p>
      <p className="text-sm">
        <Link href={`/${program.slug}/desk`}>Back to the trial desk</Link>
      </p>
    </Shell>
  );
  if (!actor)
    return page(
      <Card title="Create an account to save it">
        <p className="mb-4 max-w-[68ch] text-sm">
          An account gives the desk to your organization, encrypts it with your organization&apos;s own key, and keeps it past the {TRIAL_DAYS}-day trial. What you entered stays in this browser while
          you sign up: after you confirm your email, come back here in the same browser to finish.
        </p>
        <div className="flex flex-wrap gap-3">
          <Link href="/signup" className={buttonClass("primary")}>
            Create an account
          </Link>
          <Link href="/login" className={buttonClass("quiet")}>
            Sign in
          </Link>
        </div>
        {!siteIsOpen() && (
          <p className="mt-4 max-w-[68ch] text-sm">
            Accounts are by invitation during the beta. If you have not been invited, <Link href={`/${program.slug}#access`}>request access</Link> and we will email you.
          </p>
        )}
      </Card>,
    );
  if (isStaff(actor)) return page(<Card>Staff accounts cannot own a client organization. Sign in with a client account to save this desk.</Card>);
  if (actor.emailVerified === false) return page(<Card title="Confirm your email first">Follow the link we sent to {actor.email}, then reload this page in this browser.</Card>);
  if (actor.termsAccepted === false)
    return page(
      <Card title="Accept the site terms first">
        <p className="text-sm">
          Accept the current terms of service and privacy policy on <Link href="/app">your organizations page</Link>, then come back here.
        </p>
      </Card>,
    );
  const orgs = await listOrganizations(actor);
  // Start on the organization the trial names, or on a new one, so the desk is not saved to another by oversight.
  const match = company && orgs.find((o) => o.name.trim().toLowerCase() === company.toLowerCase());
  const chosen = match ? match.id : company ? "new" : undefined;
  return page(
    <Card title="Which organization is this for?">
      <form action={action} className="grid gap-4 sm:grid-cols-2">
        {orgs.length > 0 && (
          <label className="block">
            <span className="mb-1 block text-sm font-medium">Organization *</span>
            <select name="organization" defaultValue={chosen} className={inputClass}>
              {orgs.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
              <option value="new">A new organization</option>
            </select>
          </label>
        )}
        <label className="block">
          <span className="mb-1 block text-sm font-medium">{orgs.length ? "Name, if it is new" : "Legal name of your organization *"}</span>
          <input name="newOrganization" required={!orgs.length} maxLength={COMPANY_MAX} defaultValue={match ? undefined : company} className={inputClass} />
        </label>
        {children}
        <div className="sm:col-span-2">
          <Button type="submit">Save this desk</Button>
        </div>
      </form>
    </Card>,
  );
}
