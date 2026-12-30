import { formatUsd, type Cents } from "@/core/money";

/**
 * What a compliance desk costs: a flat price per FAA certificate by headcount, not per person.
 * Buyers compare it with their testing consortium's annual fee and with small-operator safety
 * software, both checked 2026-12-21:
 *   - Consortium: $195 plus $45 per employee a year (azcdt.com); $129 per employee a year (dottestenrollment.com).
 *   - Safety software: $100, $200, and $300 a month for 1–10, 11–25, and 26–50 employees, plus setup (asms-pro.com).
 *   - Flight operations software: $29 to $89 a month, flat (Aviatize, on capterra.com).
 * There is no setup fee: our staff cannot open a desk, so we cannot import records into one.
 */
export interface PriceTier {
  /** The largest headcount the price covers. */
  upTo: number;
  monthlyCents: Cents;
}

export interface ProgramPricing {
  /** Who is counted, in the plural, e.g. "pilots". */
  counted: string;
  /** Ascending. A headcount above the last tier is quoted. */
  tiers: PriceTier[];
  /** What the flat price is per, shown under the table. The FAA desks are priced per certificate. */
  basis?: string;
}

/** One year, the period we invoice. */
export const yearlyCents = (t: PriceTier): Cents => t.monthlyCents * 12;

/** Each tier as a headcount range and its price, ending with the size we quote. */
export function priceRows({ counted, tiers }: ProgramPricing): { size: string; price: string; yearly?: string }[] {
  const rows = tiers.map((t, i) => ({
    size: i ? `${tiers[i - 1]!.upTo + 1} to ${t.upTo} ${counted}` : `Up to ${t.upTo} ${counted}`,
    price: `${formatUsd(t.monthlyCents)} a month`,
    yearly: formatUsd(yearlyCents(t)),
  }));
  return [...rows, { size: `More than ${tiers.at(-1)!.upTo} ${counted}`, price: "Ask us for a quote" }];
}

export const priceSummary = ({ counted, tiers }: ProgramPricing): string => `From ${formatUsd(tiers[0]!.monthlyCents)} a month for up to ${tiers[0]!.upTo} ${counted}.`;

/** Said wherever a price is shown while a desk is in beta. */
export const BETA_BILLING = "No charge during the beta. We will email you before billing starts, and you can stop then and owe nothing.";
