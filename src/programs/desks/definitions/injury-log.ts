import type { DeskDefinition } from "../types";
import { COMMON_LIMITS, duty, ecfr, yearly } from "./helpers";

/**
 * The OSHA injury and illness log's year-end steps. 29 CFR 1904.32 and 1904.41 were read in
 * December 2026. The exemptions for small employers and low-hazard industries were not.
 */
export const injuryLog: DeskDefinition = {
  slug: "injury-log",
  name: "Injury Log Desk",
  tagline: "Close out each establishment's OSHA injury log: review it, have an executive certify the yearly summary, post it on time, and file it where required.",
  audience: "For employers who keep the OSHA 300 log under 29 CFR part 1904",
  signedBy: "your own company executive",
  pricing: {
    counted: "establishments",
    tiers: [
      { upTo: 1, monthlyCents: 12_50 },
      { upTo: 5, monthlyCents: 50_00 },
      { upTo: 20, monthlyCents: 150_00 },
    ],
    basis: "One flat price by the number of establishments. No setup fee.",
  },
  unit: { singular: "establishment", plural: "establishments", detail: "Address (optional)" },
  duties: [
    duty({
      key: "summary",
      scope: "unit",
      name: "Review the log and certify the yearly summary (Form 300A)",
      cite: "29 CFR 1904.32(b)(3)",
      url: ecfr(29, "1904.32"),
      schedule: yearly(2, 1),
      who: "A company executive: an owner, a corporate officer, the highest-ranking official at the establishment, or that official's immediate supervisor",
      attest: "I am a company executive as the rule defines one. I examined the OSHA 300 Log and reasonably believe, from my knowledge of how it was kept, that the annual summary is correct and complete.",
    }),
    duty({ key: "post", scope: "unit", name: "Post the summary where employee notices go, February 1 through April 30", cite: "29 CFR 1904.32(b)(6)", url: ecfr(29, "1904.32"), schedule: yearly(2, 1), who: "The employer", note: "It must stay up, unaltered and uncovered, until April 30." }),
    duty({
      key: "submit",
      scope: "unit",
      name: "Submit the Form 300A figures to OSHA electronically",
      cite: "29 CFR 1904.41",
      url: ecfr(29, "1904.41"),
      schedule: yearly(3, 2),
      who: "The employer",
      note: "Required of establishments with 250 or more employees, and of those with 20 to 249 in the industries the rule lists. Mark it not applicable otherwise. Some larger establishments also submit Forms 300 and 301.",
    }),
  ],
  courses: [],
  doesNot: ["Decide whether an injury is recordable. That judgment stays with you.", "Hold the log itself or any employee's medical details. It records only that each step was done, by whom and when.", ...COMMON_LIMITS],
  reviewed: "29 CFR 1904.32 and 1904.41 were read in December 2026. Which employers are exempt from keeping the log, and the lists of industries, were not read. No safety practitioner has reviewed this desk.",
};
