import { COMPANY_FIELDS, companyFields, type CompanyDetails } from "@/core/company";
import { Button, inputClass } from "./components";

const LOOKUP: Record<NonNullable<CompanyDetails["lookup"]>, string> = {
  found: "",
  similar: "The FAA's list of Part 135 operators has no exact match for this name. If one of these is the company, choose it.",
  none: "This name is not on the FAA's list of Part 135 operators. Enter the details yourself.",
  unavailable: "The FAA's list of Part 135 operators could not be read. Try again later, or enter the details yourself.",
};

/** The company's certificate details on either desk: filled in from public data, and editable. */
export function CompanyDetailsPanel({ details, orgId, view, action }: { details?: CompanyDetails; orgId: string; view?: string; action: (fd: FormData) => Promise<void> }) {
  const d = details ?? {};
  const summary = [d.certificate && `certificate ${d.certificate}`, d.parts && `part ${d.parts}`, d.office && `FAA office ${d.office}`].filter(Boolean).join(" · ");
  const hidden = (op: string) => (
    <>
      <input type="hidden" name="orgId" value={orgId} />
      <input type="hidden" name="op" value={op} />
      {view && <input type="hidden" name="view" value={view} />}
    </>
  );
  const Field = ({ name }: { name: "certificate" | "parts" | "office" }) => (
    <label className="block">
      <span className="mb-1 block text-sm font-medium">{COMPANY_FIELDS[name].label}</span>
      <input name={name} defaultValue={d[name]} maxLength={COMPANY_FIELDS[name].max} className={inputClass} />
    </label>
  );
  return (
    <details className="panel no-print mb-6 p-4 text-sm" open={!!d.similar?.length}>
      <summary className="cursor-pointer">
        <b>Company details</b>: {summary || "none yet"}
      </summary>
      <div className="mt-4 space-y-4">
        {d.source === "faa" && (
          <p className="max-w-[72ch] text-muted">
            Filled in from the entry for <b>{d.listedName}</b> on the FAA&apos;s public list of Part 135 operators{d.asOf && ` published ${d.asOf}`}. Check it against your operations specifications and correct
            anything that is wrong.
          </p>
        )}
        {d.lookup && LOOKUP[d.lookup] && <p className="max-w-[72ch]">{LOOKUP[d.lookup]}</p>}
        {!!d.similar?.length && (
          <ul className="space-y-2">
            {d.similar.map((o) => (
              <li key={o.certificate}>
                <form action={action} className="flex flex-wrap items-center gap-3">
                  {hidden("company_pick")}
                  <input type="hidden" name="certificate" value={o.certificate} />
                  <Button type="submit" variant="quiet">
                    Use {o.name}
                  </Button>
                  <span className="text-muted">certificate {o.certificate}</span>
                </form>
              </li>
            ))}
          </ul>
        )}
        {/* Keyed by the values so the fields show new ones after a lookup without a page load. */}
        <form key={companyFields.map((f) => d[f]).join("|")} action={action} className="grid gap-4 sm:grid-cols-3">
          {hidden("company_details")}
          <Field name="certificate" />
          <Field name="parts" />
          <Field name="office" />
          <label className="block sm:col-span-3">
            <span className="mb-1 block text-sm font-medium">{COMPANY_FIELDS.aircraft.label}</span>
            <textarea name="aircraft" defaultValue={d.aircraft} maxLength={COMPANY_FIELDS.aircraft.max} rows={3} className={inputClass} />
          </label>
          <div className="sm:col-span-3">
            <Button type="submit">Save details</Button>
          </div>
        </form>
        <form action={action} className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
          {hidden("company_lookup")}
          <Button type="submit" variant="quiet">
            Look up FAA data again
          </Button>
          <span className="text-muted">A match replaces the details above.</span>
        </form>
      </div>
    </details>
  );
}
