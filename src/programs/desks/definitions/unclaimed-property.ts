import type { DeskDefinition } from "../types";
import { COMMON_LIMITS, cycle, unchecked } from "./helpers";

/** Yearly unclaimed property reports, state by state. No state's law was read: every date is the user's to enter. */
export const unclaimedProperty: DeskDefinition = {
  slug: "unclaimed-property",
  name: "Unclaimed Property Desk",
  tagline: "Keep each state's yearly unclaimed property report and its owner notices on one calendar, with the officer who signs.",
  audience: "For businesses that hold uncashed checks, credits or deposits owed to others, under each state's unclaimed property law",
  signedBy: "your own officer",
  pricing: {
    counted: "states",
    tiers: [
      { upTo: 1, monthlyCents: 16_50 },
      { upTo: 5, monthlyCents: 60_00 },
    ],
    basis: "One flat price by the number of states you report to. No setup fee.",
  },
  unit: { singular: "state", plural: "states", detail: "Holder number (optional)" },
  duties: [
    unchecked({ key: "notices", scope: "unit", name: "Send due diligence notices to the owners", cite: "The state's unclaimed property law", schedule: cycle(12), who: "The holder", note: "Enter the date this state sets. States require notice to owners some weeks before the report." }),
    unchecked({
      key: "report",
      scope: "unit",
      name: "File the yearly unclaimed property report and remit the property",
      cite: "The state's unclaimed property law",
      schedule: cycle(12),
      who: "An officer of the holder",
      attest: "The report for this state was filed and the property remitted, and an officer verified it as the state requires.",
      note: "Enter the date this state sets. Some states require a report even when there is nothing to remit.",
    }),
  ],
  courses: [],
  doesNot: ["Find or value the property you hold, or file with any state.", "Tell you which states you owe a report. That follows where the owners' last known addresses are.", ...COMMON_LIMITS],
  reviewed: "No state's unclaimed property law was read. This desk is a calendar and a signing record: enter each state's dates from its own instructions.",
};
