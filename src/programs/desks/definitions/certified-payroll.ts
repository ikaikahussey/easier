import type { DeskDefinition } from "../types";
import { COMMON_LIMITS, duty, ecfr, every } from "./helpers";

/** Weekly certified payrolls on federally funded construction. 29 CFR 5.5(a)(3) was read in December 2026. */
export const certifiedPayroll: DeskDefinition = {
  slug: "certified-payroll",
  name: "Certified Payroll Desk",
  tagline: "Never miss a weekly certified payroll: one file per contract, with the signed Statement of Compliance recorded each week.",
  audience: "For contractors and subcontractors on Davis-Bacon work under 29 CFR part 5",
  signedBy: "your own officer or the agent who pays your workers",
  pricing: {
    counted: "active contracts",
    tiers: [
      { upTo: 1, monthlyCents: 45_00 },
      { upTo: 5, monthlyCents: 180_00 },
    ],
    basis: "One flat price by the number of active contracts. No setup fee.",
  },
  unit: { singular: "contract", plural: "contracts", detail: "Contract or project number (optional)" },
  duties: [
    duty({
      key: "weekly",
      scope: "unit",
      name: "Submit the week's certified payroll with its Statement of Compliance",
      cite: "29 CFR 5.5(a)(3)(ii)",
      url: ecfr(29, "5.5"),
      schedule: every(7, "days"),
      who: "The contractor or subcontractor, or its agent who pays or supervises the payment of the workers",
      attest: "I signed the Statement of Compliance for this week: the payroll is correct and complete, each worker was paid the full wages earned with no improper deductions, and each was paid at least the wage and fringe benefit rates for the work actually performed.",
      note: "Due for each week in which covered work is performed. Mark the file not applicable, or archive it, when the work ends. Keep payrolls three years after all work on the prime contract is completed. A false statement can be prosecuted.",
    }),
  ],
  courses: [],
  doesNot: ["Prepare the payroll or work out wage rates.", "Hold workers' names, pay or Social Security numbers. It records only that each week's payroll went in, when, and who signed.", ...COMMON_LIMITS],
  reviewed: "29 CFR 5.5(a)(3) was read in December 2026. State prevailing wage laws and the awarding agency's own submission rules were not.",
};
