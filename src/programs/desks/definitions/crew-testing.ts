import type { DeskDefinition } from "../types";
import { COMMON_LIMITS, cycle, duty, ecfr, once, unchecked, yearly } from "./helpers";

/** Drug testing for charter boat and other marine crews. 46 CFR 16.230 and 16.500 were read in December 2026. */
export const crewTesting: DeskDefinition = {
  slug: "crew-testing",
  name: "Crew Testing Desk",
  tagline: "Keep a marine employer's random drug testing count and yearly Coast Guard report on schedule, with one file per crewmember.",
  audience: "For charter boat operators and other marine employers under 46 CFR part 16",
  signedBy: "your own owner or designated employer representative",
  pricing: {
    counted: "crewmembers",
    tiers: [
      { upTo: 10, monthlyCents: 29_00 },
      { upTo: 25, monthlyCents: 59_00 },
    ],
    basis: "One flat price per employer. No setup fee.",
  },
  unit: { singular: "crewmember", plural: "crewmembers", person: true, detail: "Vessel (optional)" },
  duties: [
    unchecked({ key: "pre-employment", scope: "unit", name: "Pre-employment drug test on file", cite: "46 CFR 16.210", schedule: once, who: "The marine employer", note: "From general knowledge. The section was not read." }),
    unchecked({ key: "credential", renews: true, scope: "unit", name: "Coast Guard credential expiry", cite: "The crewmember's credential", schedule: cycle(60), who: "The crewmember", note: "Enter the date printed on the credential." }),
    duty({
      key: "random",
      name: "Random drug tests for the year: at least 50 percent of covered crewmembers",
      cite: "46 CFR 16.230",
      url: ecfr(46, "16.230"),
      schedule: yearly(12, 31),
      who: "The marine employer, or its consortium",
      note: "Selection must be by a scientifically valid method that gives every covered crewmember an equal chance each time. Tests are unannounced and spread through the year. The Coast Guard may lower the rate to 25 percent.",
    }),
    duty({
      key: "mis",
      name: "File the yearly drug testing data report",
      cite: "46 CFR 16.500",
      url: ecfr(46, "16.500"),
      schedule: yearly(3, 15),
      who: "The marine employer, or a consortium on its behalf",
      note: "By March 15 for the year before. An employer with 10 or fewer covered employees may stop after filing three years in a row. If a consortium files for you, you remain responsible for its accuracy.",
    }),
  ],
  courses: [],
  doesNot: ["Select crewmembers for testing or collect specimens. Your consortium does, or you do it under your own program.", "Hold test results. Enter none here.", ...COMMON_LIMITS],
  reviewed: "46 CFR 16.230 and 16.500 were read in December 2026. Sections on pre-employment, post-casualty and reasonable-cause testing were not. No marine drug testing practitioner has reviewed this desk.",
};
