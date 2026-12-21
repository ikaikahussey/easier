import { AiRunner } from "@/core/ai/llm";
import { formatUsd } from "@/core/money";
import type { ReviewSection } from "@/core/product";
import { fields } from "@/core/render";
import { runRules, type Finding } from "@/core/rules";
import { ValidationError } from "@/core/services/context";
import { grossReceipts, TRIAL_BALANCE } from "@/domains/nonprofit/ledger";
import { books } from "./books";
import { PRICING } from "./form-990";
import { selectFormType } from "./form-990/form-type";

export interface TrialBalancePreview {
  sections: ReviewSection[];
  findings: Finding[];
  /** List price for the form this trial balance calls for. Form 990 only. */
  price?: number;
}

/**
 * What a visitor sees from a trial balance before creating an account: every account classified,
 * the statements, and the checks. Deterministic: no model is called, so an anonymous upload is
 * never sent to one, and accounts no rule matches are listed for a person to place.
 */
export async function previewTrialBalance(slug: string, csv: string): Promise<TrialBalancePreview> {
  if (slug !== "form-990" && slug !== "books") throw new ValidationError(["Unknown product"]);
  let parsed: unknown;
  try {
    parsed = TRIAL_BALANCE.parse(csv);
  } catch (e) {
    throw new ValidationError([(e as Error).message]);
  }
  const input = {
    org: { name: "" },
    period: "",
    intake: { basis: "accrual" as const },
    documents: { [TRIAL_BALANCE.kind]: parsed },
    overrides: { mappings: {}, text: {} },
    prior: [],
  };
  const { data } = await books.build(input, new AiRunner(undefined));
  const findings = runRules(books.rules, { input, data });
  const [summary, ...statements] = books.render(data, input);
  if (slug === "books") {
    // The visitor was not asked for a basis, so do not state one.
    const figures = summary!.kind === "fields" ? { ...summary!, fields: summary!.fields.filter((f) => f.label !== "Basis") } : summary!;
    return { sections: [figures, ...statements], findings };
  }
  const receipts = grossReceipts(data.ledger);
  const form = selectFormType(receipts, data.ledger.totals.assets);
  return {
    sections: [
      fields("form", "Which return you file", [
        ["Form", form.formType],
        ["Why", form.reason],
        ["Gross receipts", formatUsd(receipts)],
        ["Total assets", formatUsd(data.ledger.totals.assets)],
      ]),
      ...statements,
    ],
    findings,
    price: PRICING[form.formType],
  };
}
