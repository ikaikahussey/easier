import type { DeskDefinition } from "../types";
import { COMMON_LIMITS, cycle, duty, ecfr, every, once, unchecked, yearly } from "./helpers";

/**
 * Driver qualification files and the yearly drug and alcohol checks for motor carriers.
 * 49 CFR 382.305, 382.701, 391.25, 391.45 and 391.51 were read in December 2026.
 */
export const driverFiles: DeskDefinition = {
  slug: "driver-files",
  name: "Driver File Desk",
  tagline: "Keep each driver's qualification file current: the yearly record review, the medical certificate, the Clearinghouse query, and the random testing count.",
  audience: "For motor carriers under 49 CFR parts 382 and 391",
  signedBy: "your own safety manager or owner",
  pricing: {
    counted: "drivers",
    tiers: [
      { upTo: 5, monthlyCents: 39_00 },
      { upTo: 15, monthlyCents: 135_00 },
      { upTo: 40, monthlyCents: 360_00 },
    ],
    basis: "One flat price per carrier, by the number of drivers. No setup fee.",
  },
  unit: { singular: "driver", plural: "drivers", person: true, detail: "Terminal or truck (optional)" },
  duties: [
    duty({ key: "file", scope: "unit", name: "Driver qualification file complete", cite: "49 CFR 391.51", url: ecfr(49, "391.51"), schedule: once, who: "The carrier", note: "The application, road test, record inquiries and the other papers the section lists." }),
    duty({
      key: "mvr",
      scope: "unit",
      name: "Yearly motor vehicle record inquiry and review",
      cite: "49 CFR 391.25",
      url: ecfr(49, "391.25"),
      schedule: every(12),
      who: "The person at the carrier who reviewed the record",
      attest: "I obtained this driver's motor vehicle record covering the past 12 months from every state where they held a license, reviewed it, and put a note of the review with my name and the date in the file.",
    }),
    duty({ key: "medical", scope: "unit", name: "Medical examiner's certificate", cite: "49 CFR 391.45", url: ecfr(49, "391.45"), schedule: every(24), who: "The driver, with a certified medical examiner", note: "24 months at most. Enter the certificate's own date if the examiner set a shorter one." }),
    duty({ key: "clearinghouse", scope: "unit", name: "Yearly Clearinghouse query", cite: "49 CFR 382.701(b)", url: ecfr(49, "382.701"), schedule: every(12), who: "The carrier, or the consortium it has authorized", note: "CDL drivers only. Keep the record of each query three years." }),
    unchecked({ key: "license", renews: true, scope: "unit", name: "Driver's license expiry", cite: "State licensing law", schedule: cycle(0), who: "The driver", note: "Enter the date printed on the license." }),
    duty({
      key: "random",
      name: "Random tests for the year: drugs at 50 percent and alcohol at 10 percent of driver positions",
      cite: "49 CFR 382.305",
      url: ecfr(49, "382.305"),
      schedule: yearly(12, 31),
      who: "The carrier, or its consortium",
      note: "CDL drivers only. The rates were read in December 2026; the agency can change them for a coming year by notice.",
    }),
  ],
  courses: [],
  doesNot: [
    "Query the Clearinghouse or order a motor vehicle record. Those need your own registered accounts.",
    "Run a random selection. Your consortium does, or you do it under your own program.",
    "Hold license numbers, Social Security numbers or test results. Keep those in the file itself.",
    ...COMMON_LIMITS,
  ],
  reviewed: "49 CFR 382.305, 382.701, 391.25, 391.45 and 391.51 were read in December 2026. Whether an owner-operator must use a consortium was not checked. No motor carrier safety practitioner has reviewed this desk.",
};
