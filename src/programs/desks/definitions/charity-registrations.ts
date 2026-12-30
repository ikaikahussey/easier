import type { DeskDefinition } from "../types";
import { afterYearEnd, COMMON_LIMITS, cycle, duty, unchecked } from "./helpers";

/**
 * A nonprofit's recurring filings: the federal return and each state's charity registration.
 * The 2025 Form 990 instructions and HRS 467B-6.5 were read in December 2026. Other states' rules were not.
 */
export const charityRegistrations: DeskDefinition = {
  slug: "charity-registrations",
  name: "Charity Registration Desk",
  tagline: "Keep a nonprofit's federal return, state charity registrations and grant reports on one calendar, each with the officer who signs it.",
  audience: "For nonprofits that ask the public for donations in one state or many",
  signedBy: "your own officer",
  pricing: {
    counted: "state registrations",
    tiers: [
      { upTo: 1, monthlyCents: 6_25 },
      { upTo: 10, monthlyCents: 62_50 },
      { upTo: 41, monthlyCents: 250_00 },
    ],
    basis: "One flat price by the number of states you are registered in. No setup fee.",
  },
  unit: { singular: "state registration", plural: "state registrations", detail: "Registration number (optional)" },
  duties: [
    duty({
      key: "form-990",
      name: "File Form 990, 990-EZ or 990-N",
      cite: "IRS Form 990 instructions",
      schedule: afterYearEnd(5, 15),
      who: "An officer, and a paid preparer with a PTIN if one prepared it",
      attest: "The return for the year was filed electronically and accepted, and an officer of the organization signed it.",
      note: "Due the 15th day of the 5th month after the fiscal year ends. Three missed years in a row end tax-exempt status automatically.",
    }),
    unchecked({ key: "renewal", scope: "unit", name: "Renew the state charitable solicitation registration", cite: "The state's charitable solicitation law", schedule: cycle(12), who: "An officer", note: "Enter the date this state sets. Each state's date, fee and form differ, and they were not read." }),
    unchecked({ key: "financial-report", scope: "unit", name: "File the state's annual financial report", cite: "The state's charitable solicitation law", schedule: cycle(12), who: "An officer", note: "In Hawaii the report is a copy of the Form 990, due within 10 business days of filing it with the IRS (HRS 467B-6.5, read December 2026). Other states were not read." }),
  ],
  courses: [],
  doesNot: ["File anything with a state or the IRS. It keeps the calendar and the record of who signed.", "Tell you which states you must register in. That depends on where and how you ask for donations.", ...COMMON_LIMITS],
  reviewed: "The 2025 IRS Form 990 instructions and HRS 467B-6.5 were read in December 2026. No other state's charity law was read. Add grant reports as your own deadlines.",
};
