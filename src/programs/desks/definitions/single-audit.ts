import type { DeskDefinition } from "../types";
import { afterYearEnd, byDefault, COMMON_LIMITS, duty, ecfr } from "./helpers";

/** The single audit for organizations spending federal awards. 2 CFR 200.501 and 200.512 were read in December 2026. */
export const singleAudit: DeskDefinition = {
  slug: "single-audit",
  name: "Federal Award Audit Desk",
  tagline: "Know each year whether your federal spending requires a single audit, and get the audit package in on time.",
  audience: "For nonprofits and local agencies that spend federal awards, under 2 CFR part 200 subpart F",
  signedBy: "your own officer, with an independent auditor",
  pricing: {
    counted: "federal awards",
    tiers: [
      { upTo: 5, monthlyCents: 49_00 },
      { upTo: 20, monthlyCents: 99_00 },
    ],
    basis: "One flat price per organization. No setup fee.",
  },
  duties: [
    byDefault({
      key: "threshold",
      name: "Add up the federal awards spent in the fiscal year",
      cite: "2 CFR 200.501",
      url: ecfr(2, "200.501"),
      schedule: afterYearEnd(1),
      who: "The finance lead",
      attest: "I totaled the federal awards the organization spent in the fiscal year and recorded whether the total reached $1,000,000.",
      note: "At $1,000,000 or more spent in the year, a single or program-specific audit is required. The rule sets no date for the count; this desk asks one month after year end.",
    }),
    duty({
      key: "submission",
      name: "Submit the audit reporting package and data collection form",
      cite: "2 CFR 200.512(a)",
      url: ecfr(2, "200.512"),
      schedule: afterYearEnd(9),
      who: "The auditee, with its auditor",
      note: "Due 30 calendar days after you receive the auditor's report or nine months after the fiscal year ends, whichever is earlier. Mark it not applicable in a year below the threshold.",
    }),
  ],
  courses: [],
  doesNot: ["Perform the audit. That takes an independent certified public accountant.", "Submit the package. That takes your own account and your officer's certification.", ...COMMON_LIMITS],
  reviewed: "2 CFR 200.501 and 200.512 were read in December 2026. Each grant's own reporting terms were not; add them as your own deadlines.",
};
