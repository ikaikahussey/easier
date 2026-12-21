import { requestProgramAccessAction } from "@/app/actions";
import { siteIsOpen } from "@/core/services/auth";
import { Button, Card, inputClass, Notice } from "./components";

/** The contact form on a program's public page. By invitation, it is how to ask for an account. */
export function AccessRequest({ program, requested, error }: { program: string; requested?: string; error?: string }) {
  const open = siteIsOpen();
  return (
    <section id="access" className="mx-auto max-w-xl scroll-mt-6">
      <Notice error={requested ? undefined : error} success={requested ? "Request received. We will email you." : undefined} />
      <Card title={open ? "Questions first?" : "Request an account"}>
        <p className="mb-4 text-sm">
          {open ? "Leave your work email and we will write to you." : "You can use the trial desk now. Accounts, which keep your desk, go to a small number of operators during the beta."}
        </p>
        <form action={requestProgramAccessAction} className="space-y-4">
          <input type="hidden" name="program" value={program} />
          <label className="block">
            <span className="mb-1 block text-sm font-bold">Work email</span>
            <input name="email" type="email" required autoComplete="email" className={inputClass} />
          </label>
          <Button type="submit" variant="quiet">
            {open ? "Email me" : "Request access"}
          </Button>
        </form>
      </Card>
    </section>
  );
}
