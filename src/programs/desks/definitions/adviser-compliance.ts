import type { DeskDefinition } from "../types";
import { COMMON_LIMITS, daysAfterYearEnd, duty, ecfr, every, onDates, once, unchecked, yearly } from "./helpers";

/**
 * A small investment adviser's yearly compliance calendar. 17 CFR 275.204-1, 275.206(4)-2 and
 * 275.206(4)-7 were read in December 2026.
 */
export const adviserCompliance: DeskDefinition = {
  slug: "adviser-compliance",
  name: "Adviser Compliance Desk",
  tagline: "Keep an investment adviser's yearly compliance review, Form ADV update and custody examination on schedule, signed by its chief compliance officer.",
  audience: "For registered investment advisers under 17 CFR part 275",
  signedBy: "your own chief compliance officer",
  pricing: {
    counted: "advisory staff",
    tiers: [
      { upTo: 3, monthlyCents: 250_00 },
      { upTo: 10, monthlyCents: 450_00 },
    ],
    basis: "One flat price per firm. No setup fee.",
  },
  duties: [
    duty({ key: "cco", name: "Designate the chief compliance officer", cite: "17 CFR 275.206(4)-7(c)", url: ecfr(17, "275.206(4)-7"), schedule: once, who: "The firm", note: "The officer administers the firm's written policies and procedures and must be a supervised person of the firm." }),
    duty({
      key: "annual-review",
      name: "Yearly review of the compliance policies and procedures",
      cite: "17 CFR 275.206(4)-7(b)",
      url: ecfr(17, "275.206(4)-7"),
      schedule: every(12),
      who: "The chief compliance officer",
      attest: "I am the firm's chief compliance officer. I reviewed whether our written policies and procedures are adequate and whether they are being carried out effectively.",
      note: "No less often than once a year.",
    }),
    duty({ key: "adv", name: "File the annual updating amendment to Form ADV", cite: "17 CFR 275.204-1(a)", url: ecfr(17, "275.204-1"), schedule: daysAfterYearEnd(90), who: "The firm", note: "Within 90 days after the fiscal year ends." }),
    duty({ key: "custody", name: "Surprise examination of client assets by an independent public accountant", cite: "17 CFR 275.206(4)-2", url: ecfr(17, "275.206(4)-2"), schedule: yearly(12, 31), who: "An independent public accountant", note: "At least once each calendar year when the firm has custody. Mark it not applicable if you do not, or if an exception in the rule covers you." }),
    unchecked({ key: "brochure", name: "Deliver or offer the updated brochure to clients", cite: "17 CFR 275.204-3", schedule: daysAfterYearEnd(120), who: "The firm", note: "From general knowledge. The section was not read." }),
    unchecked({ key: "transactions", name: "Collect access persons' quarterly securities transaction reports", cite: "17 CFR 275.204A-1", schedule: onDates([1, 30], [4, 30], [7, 30], [10, 30]), who: "The chief compliance officer", note: "From general knowledge. The section was not read." }),
  ],
  courses: [],
  doesNot: ["Serve as your chief compliance officer, who must be one of the firm's own supervised persons.", "File Form ADV. That takes your own IARD account.", ...COMMON_LIMITS],
  reviewed: "17 CFR 275.204-1, 275.206(4)-2 and 275.206(4)-7 were read in December 2026. Sections 204-3 and 204A-1 and state adviser rules were not. No securities lawyer has reviewed this desk.",
};
