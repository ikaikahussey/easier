import type { DeskDefinition } from "../types";
import { COMMON_LIMITS, cycle, duty, onDates, once, unchecked, yearly } from "./helpers";

const monthly20 = { kind: "monthly", day: 20 } as const;

/**
 * Hawaii vacation rentals: the transient accommodations tax returns. The Department of Taxation's
 * TAT brochure and HRS 237D-4 were read in December 2026. County rules were not read at their source.
 */
export const rentalTax: DeskDefinition = {
  slug: "rental-tax",
  name: "Vacation Rental Tax Desk",
  tagline: "Keep each Hawaii rental's periodic and yearly tax returns, its registration display and its county renewal on one calendar.",
  audience: "For owners and managers of Hawaii transient accommodations under HRS chapter 237D",
  signedBy: "the owner or the owner's authorized agent",
  pricing: {
    counted: "rental units",
    tiers: [
      { upTo: 1, monthlyCents: 29_00 },
      { upTo: 5, monthlyCents: 129_00 },
      { upTo: 20, monthlyCents: 449_00 },
    ],
    basis: "One flat price by the number of rental units. No setup fee.",
  },
  unit: { singular: "rental unit", plural: "rental units", detail: "Address or unit (optional)" },
  duties: [
    duty({ key: "registration", scope: "unit", name: "Registration number and local contact displayed in the unit and in every advertisement", cite: "HRS 237D-4", schedule: once, who: "The operator", note: "The local contact must be on the same island. Fines run from $500 to $5,000 a day." }),
    duty({
      key: "periodic",
      scope: "unit",
      name: "Periodic transient accommodations tax return (Form TA-1)",
      cite: "Hawaii Department of Taxation, TAT brochure",
      schedule: monthly20,
      choices: {
        monthly: { label: "Monthly filer", schedule: monthly20 },
        quarterly: { label: "Quarterly filer", schedule: onDates([1, 20], [4, 20], [7, 20], [10, 20]) },
        semiannual: { label: "Semiannual filer", schedule: onDates([1, 20], [7, 20]) },
      },
      checked: false,
      who: "The operator or its agent",
      note: "The brochure read sets monthly, quarterly or semiannual filing. The 20th-day due date for each period is from general knowledge. The general excise tax return runs on the same periods.",
    }),
    duty({ key: "annual", scope: "unit", name: "Annual transient accommodations tax return (Form TA-2)", cite: "Hawaii Department of Taxation, TAT brochure", schedule: yearly(4, 20), who: "The operator or its agent", note: "April 20 for a calendar-year filer." }),
    unchecked({ key: "county", scope: "unit", name: "County registration or permit renewal", cite: "County ordinance", schedule: cycle(12), who: "The owner", note: "Enter the date your county sets. County rules were not read at their source." }),
  ],
  courses: [],
  doesNot: ["File a return or pay tax. That takes your own Hawaii Tax Online account.", "Work out the tax owed.", ...COMMON_LIMITS],
  reviewed: "The Hawaii Department of Taxation's TAT brochure and HRS 237D-4 were read in December 2026. The county surcharge and county registration rules were not read at their source.",
};
