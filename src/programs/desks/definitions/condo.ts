import type { DeskDefinition } from "../types";
import { afterYearEnd, byDefault, COMMON_LIMITS, duty, every, unchecked, yearly } from "./helpers";

/**
 * Hawaii condominium associations under HRS chapter 514B. Sections 514B-103, -132, -148 and -150
 * were read on the Legislature's site in December 2026. A 2026 bill easing these duties for small
 * associations was read, but whether it became law was not confirmed.
 */
export const condo: DeskDefinition = {
  slug: "condo-association",
  name: "Condo Association Desk",
  tagline: "Track a Hawaii condominium association's yearly budget and reserves, its audit, its registration every two years, and its bond.",
  audience: "For Hawaii condominium associations under HRS chapter 514B",
  signedBy: "your own board of directors",
  pricing: {
    counted: "units in the association",
    tiers: [
      { upTo: 50, monthlyCents: 149_00 },
      { upTo: 200, monthlyCents: 249_00 },
    ],
    basis: "One flat price per association. No setup fee.",
  },
  duties: [
    duty({ key: "budget", name: "Adopt next year's budget with its reserve figures", cite: "HRS 514B-148", schedule: afterYearEnd(0), who: "The board", note: "Due before the new fiscal year begins. Set the month your fiscal year ends." }),
    duty({ key: "reserve-review", name: "Independent review of the reserve study", cite: "HRS 514B-148", schedule: every(36), who: "An independent reserve study preparer", note: "At least every three years." }),
    byDefault({ key: "audit", name: "Yearly audit and unannounced check of cash balances", cite: "HRS 514B-150", schedule: afterYearEnd(4), who: "A public accountant", note: "Associations with fewer than 20 units may waive it by vote. The section read sets no date; this desk asks four months after year end." }),
    duty({ key: "registration", name: "Register the association with the Real Estate Commission", cite: "HRS 514B-103", schedule: yearly(6, 30, "odd"), who: "The board or its managing agent", note: "Registration runs two years and ends June 30 of each odd-numbered year." }),
    byDefault({ key: "bond", name: "Fidelity bond in force", cite: "HRS 514B-103", schedule: every(12), who: "The board", note: "Registration requires it. Check it at each policy renewal." }),
    byDefault({ key: "managing-agent", name: "Managing agent's license and bond checked", cite: "HRS 514B-132", schedule: every(12), who: "The board", note: "A managing agent must be a licensed real estate broker or a qualifying trust company, and bonded. Mark it not applicable if you self-manage." }),
    unchecked({ key: "annual-meeting", name: "Annual association meeting", cite: "HRS chapter 514B", schedule: every(12), who: "The board", note: "From general knowledge. The section that sets it was not read." }),
  ],
  courses: [],
  doesNot: ["Prepare the reserve study or the audit. It records that the right person did, and when.", "Act as your managing agent, which takes a broker's license.", ...COMMON_LIMITS],
  reviewed: "HRS 514B-103, 514B-132, 514B-148 and 514B-150 were read in December 2026. The annual meeting rule and your own bylaws were not. No association lawyer or manager has reviewed this desk.",
};
