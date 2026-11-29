"use client";

import { useActionState } from "react";
import type { FormState } from "@/app/actions";
import { saveStartAction } from "@/app/start/actions";
import type { FormSpec } from "@/core/fields";
import { Button, Card, FormFields, Notice, inputClass } from "./components";

/** The first step of the journey: the organization and the service's questions. No account yet. */
export function StartForm(props: {
  slug: string;
  /** Products only. */
  periodLabel?: string;
  form?: FormSpec;
  initial?: Record<string, string>;
  submitLabel: string;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveStartAction, {});
  const values = state.values ?? props.initial ?? {};
  return (
    <form action={action}>
      <Notice error={state.error} />
      <input type="hidden" name="slug" value={props.slug} />
      <Card title="Your organization">
        <div className="grid gap-4 sm:grid-cols-3">
          <label className="block sm:col-span-3">
            <span className="mb-1 block text-sm font-medium">Organization name *</span>
            <input name="orgName" required className={inputClass} defaultValue={values.orgName} autoComplete="organization" />
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-medium">EIN</span>
            <input name="ein" className={inputClass} defaultValue={values.ein} placeholder="12-3456789" inputMode="numeric" />
          </label>
          <label className="block sm:col-span-2">
            <span className="mb-1 block text-sm font-medium">Website</span>
            <input name="website" className={inputClass} defaultValue={values.website} />
          </label>
        </div>
      </Card>
      {props.periodLabel && (
        <Card title="Period">
          <label className="block max-w-xs">
            <span className="mb-1 block text-sm font-medium">{props.periodLabel} *</span>
            <input name="period" type="date" required className={inputClass} defaultValue={values.period} />
          </label>
        </Card>
      )}
      {props.form && (
        // Remount on each failed submit so defaults reflect the returned values.
        <div key={JSON.stringify(values).length}>
          <FormFields form={props.form} values={values} />
        </div>
      )}
      <Button type="submit" disabled={pending}>
        {pending ? "Saving…" : props.submitLabel}
      </Button>
    </form>
  );
}
