import type { DeskDefinition } from "../types";
import { COMMON_LIMITS, cycle, duty, ecfr, unchecked, yearly } from "./helpers";

/** A small community water system's yearly water quality report. 40 CFR 141.152 and 141.155 were read in December 2026. */
export const waterSystem: DeskDefinition = {
  slug: "water-system",
  name: "Small Water System Desk",
  tagline: "Get the yearly water quality report to customers by July 1 and its certification to the state on time.",
  audience: "For small community water systems under 40 CFR part 141 subpart O",
  signedBy: "your own system operator or owner",
  pricing: {
    counted: "service connections",
    tiers: [
      { upTo: 500, monthlyCents: 49_00 },
      { upTo: 3300, monthlyCents: 99_00 },
    ],
    basis: "One flat price per water system. No setup fee.",
  },
  duties: [
    duty({ key: "report", name: "Distribute the Consumer Confidence Report to customers", cite: "40 CFR 141.155", url: ecfr(40, "141.155"), schedule: yearly(7, 1), who: "The water system", note: "By July 1 each year. Systems serving 10,000 or more people also distribute a second time each year. Keep copies at least three years." }),
    duty({
      key: "certification",
      name: "Send the report and the certification to the primacy agency",
      cite: "40 CFR 141.155(c)",
      url: ecfr(40, "141.155"),
      schedule: yearly(7, 11),
      who: "The water system",
      attest: "The report was distributed to customers, and its information is correct and consistent with the compliance monitoring data already submitted to the primacy agency.",
      note: "No later than 10 days after the date the report is due to customers.",
    }),
    unchecked({ key: "operator-license", name: "Operator certification renewal", cite: "State operator certification rules", schedule: cycle(12), who: "The certified operator", note: "Enter the date your state sets." }),
  ],
  courses: [],
  doesNot: ["Write the report or take samples. Add your sampling schedule as your own deadlines.", ...COMMON_LIMITS],
  reviewed: "40 CFR 141.152 and 141.155 were read in December 2026. Your state's own rules and your system's monitoring schedule were not.",
};
