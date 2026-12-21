import Link from "next/link";
import type { ReactNode } from "react";
import { COMPANY_MAX, TRIAL_DAYS } from "@/core/services/trials";
import { Button, buttonClass, Card, inputClass, Notice } from "./components";
import { liveTrial } from "./trial";

/** The way into a trial desk from a program's public page. `children` are the settings the desk needs to start. */
export async function OpenDesk({ program, error, action, children }: { program: string; error?: string; action: (fd: FormData) => Promise<void>; children: ReactNode }) {
  if (await liveTrial(program))
    return (
      <Card title="Your trial desk is open">
        <p className="mb-4 text-sm">Pick up where you left off, in this browser.</p>
        <div className="flex flex-wrap gap-3">
          <Link href={`/${program}/desk`} className={buttonClass("primary")}>
            Open your desk
          </Link>
          <Link href={`/${program}/save`} className={buttonClass("quiet")}>
            Save it to an organization
          </Link>
        </div>
      </Card>
    );
  return (
    <Card title="Open a desk now, no account">
      <Notice error={error} />
      <form action={action} className="grid gap-4 sm:grid-cols-2">
        <label className="block sm:col-span-2">
          <span className="mb-1 block text-sm font-medium">Company *</span>
          <input name="company" required maxLength={COMPANY_MAX} autoComplete="organization" className={inputClass} />
        </label>
        {children}
        <div className="sm:col-span-2">
          <Button type="submit">Open the desk</Button>
          <p className="mt-3 max-w-[72ch] text-xs text-muted">
            The desk is kept for {TRIAL_DAYS} days in this browser. You need an account only to save it to your organization. Using it is subject to the <Link href="/terms">terms</Link> and{" "}
            <Link href="/privacy">privacy policy</Link>.
          </p>
        </div>
      </form>
    </Card>
  );
}
