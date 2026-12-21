"use client";

import Link from "next/link";
import { useActionState } from "react";
import { previewTrialBalanceAction, type PreviewState } from "@/app/actions";
import { formatUsd } from "@/core/money";
import { Button, buttonClass, Card, Findings, inputClass, Notice, Worksheet } from "./components";

/** Upload a trial balance and see the result, with no account. */
export function PreviewForm({ product, showPrice, next }: { product: string; showPrice: boolean; next: { text: string; label: string; href: string } }) {
  const [state, action, pending] = useActionState<PreviewState, FormData>(previewTrialBalanceAction, {});
  const { preview } = state;
  return (
    <>
      <Card title="Try it with your own numbers">
        <Notice error={state.error} />
        <form action={action} className="space-y-4">
          <input type="hidden" name="product" value={product} />
          <label className="block max-w-xl">
            <span className="mb-1 block text-sm font-bold">Year-to-date trial balance (CSV)</span>
            <input name="file" type="file" accept=".csv,text/csv" required className={inputClass} />
            <span className="mt-1 block text-xs text-muted">
              Export it from QuickBooks, Xero, or Aplos with account number, name, type, debit, and credit. We read the file to show you the result and do not store it.
            </span>
          </label>
          <Button type="submit" disabled={pending}>
            {pending ? "Reading…" : "Show my numbers"}
          </Button>
        </form>
      </Card>
      {preview && (
        <>
          <p className="mb-4 max-w-[72ch] text-sm">
            A preview from this file alone, using fixed rules. A person has not reviewed it. Accounts we could not place are listed under checks, and left on a catch-all line until someone places them.
          </p>
          <Worksheet sections={preview.sections} />
          <Card title="Checks">
            <Findings findings={preview.findings} />
          </Card>
          <Card title="Next">
            {showPrice && preview.price !== undefined && <p className="mb-2 font-bold">Your return: {formatUsd(preview.price)}, before any additional schedules.</p>}
            <p className="mb-4 text-sm">{next.text}</p>
            <Link href={next.href} className={buttonClass("primary")}>
              {next.label}
            </Link>
          </Card>
        </>
      )}
    </>
  );
}
