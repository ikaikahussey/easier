import Link from "next/link";
import { signUpAction } from "@/app/actions";
import { MIN_PASSWORD_LENGTH, siteIsOpen } from "@/core/services/auth";
import { Button, Card, Notice, PageTitle, Shell, inputClass } from "@/ui/components";
import { TermsAcceptance } from "@/ui/terms-acceptance";
import { lineName } from "@/start";
import { pendingStart } from "@/ui/start-cookie";
import { StartSteps } from "@/ui/start-steps";

// Access mode is read per request.
export const dynamic = "force-dynamic";

export default async function SignUp({ searchParams }: { searchParams: Promise<{ error?: string; pending?: string }> }) {
  const { error, pending } = await searchParams;
  const open = siteIsOpen();
  const draft = open ? await pendingStart() : undefined;
  return (
    <Shell>
      <div className="mx-auto max-w-md">
        <PageTitle kicker={open ? undefined : "Invitation only until launch"}>Create your account</PageTitle>
        {draft && (
          <>
            <StartSteps current={3} priced={!!draft.quote} />
            <p className="mb-4 text-sm">
              Last step. Your answers for {lineName(draft.line)} ({draft.org.name}) are saved and will be attached to this account.
            </p>
          </>
        )}
        <Notice
          error={error}
          success={
            pending && open
              ? "We could not create an account for this email. If it already has an account, sign in instead, or use an emailed sign-in link to reset the password."
              : pending
              ? "We could not create an account for this email right now. If it already has an account, sign in instead. If it does not have access yet, it is on the waitlist and we will be in touch."
              : undefined
          }
        />
        <Card>
          <form action={signUpAction} className="space-y-4">
            <label className="block">
              <span className="mb-1 block text-sm font-bold">Your name</span>
              <input name="name" type="text" autoComplete="name" maxLength={120} className={inputClass} />
            </label>
            <label className="block">
              <span className="mb-1 block text-sm font-bold">Email</span>
              <input name="email" type="email" required autoComplete="email" className={inputClass} />
              <span className="mt-1 block text-xs text-muted">This is your username. We will send a confirmation link to it.</span>
            </label>
            <label className="block">
              <span className="mb-1 block text-sm font-bold">Password</span>
              <input name="password" type="password" required minLength={MIN_PASSWORD_LENGTH} autoComplete="new-password" className={inputClass} />
              <span className="mt-1 block text-xs text-muted">At least {MIN_PASSWORD_LENGTH} characters.</span>
            </label>
            <label className="block">
              <span className="mb-1 block text-sm font-bold">Confirm password</span>
              <input name="confirm" type="password" required minLength={MIN_PASSWORD_LENGTH} autoComplete="new-password" className={inputClass} />
            </label>
            <TermsAcceptance />
            <Button type="submit">Create account</Button>
          </form>
        </Card>
        <p className="mt-4 text-sm text-muted">
          Already have an account? <Link href="/login">Sign in</Link>.
        </p>
      </div>
    </Shell>
  );
}
