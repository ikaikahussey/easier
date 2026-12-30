import type { DeskDefinition } from "../types";
import { COMMON_LIMITS, duty, ecfr, every, unchecked } from "./helpers";

/**
 * CMMC Level 1 for small defense suppliers: the yearly self-assessment and affirmation.
 * 32 CFR 170.15 and 170.22 were read in December 2026.
 */
export const cmmc: DeskDefinition = {
  slug: "defense-self-assessment",
  name: "Defense Supplier Desk",
  tagline: "Run the yearly CMMC Level 1 self-assessment and get the senior official's affirmation recorded on time.",
  audience: "For defense contractors and subcontractors holding federal contract information, under 32 CFR part 170",
  signedBy: "your own Affirming Official",
  pricing: {
    counted: "employees",
    tiers: [
      { upTo: 50, monthlyCents: 99_00 },
      { upTo: 250, monthlyCents: 199_00 },
    ],
    basis: "One flat price per company. No setup fee.",
  },
  duties: [
    duty({
      key: "self-assessment",
      name: "Level 1 self-assessment, with the result entered in SPRS",
      cite: "32 CFR 170.15(a)(1)",
      url: ecfr(32, "170.15"),
      schedule: every(12),
      who: "The company",
      note: "Against the 15 basic safeguarding requirements of FAR clause 52.204-21. Every one must be met: no plan of action is allowed at Level 1. Keep the evidence six years.",
    }),
    duty({
      key: "affirmation",
      name: "Affirmation of continuing compliance, entered in SPRS",
      cite: "32 CFR 170.22",
      url: ecfr(32, "170.22"),
      schedule: every(12),
      who: "The Affirming Official: the senior-level representative with authority to affirm",
      attest: "I am this company's Affirming Official. I affirmed in SPRS that the company meets, and will keep meeting, every Level 1 requirement.",
    }),
    unchecked({ key: "sam", name: "Renew the SAM.gov registration", cite: "FAR 52.204-7", schedule: every(12), who: "The company's registration administrator", note: "From general knowledge. The clause was not read." }),
  ],
  courses: [],
  doesNot: ["Enter anything in SPRS or SAM.gov. Those take your own accounts and your own official's statement.", "Assess Level 2 or Level 3, which need an outside assessor or the government.", ...COMMON_LIMITS],
  reviewed: "32 CFR 170.15 and 170.22 were read in December 2026. FAR 52.204-21 and 52.204-7 were not. No CMMC practitioner has reviewed this desk.",
};
