import type { DeskDefinition } from "../types";
import { COMMON_LIMITS, course, duty, ecfr, every, q, yearly } from "./helpers";

/**
 * Food facilities under the FDA preventive controls rule. 21 CFR 1.230, 117.4, 117.10, 117.165,
 * 117.170 and 123.8 were read in December 2026.
 */
export const foodSafety: DeskDefinition = {
  slug: "food-safety-plan",
  name: "Food Safety Plan Desk",
  tagline: "Keep a food facility's safety plan current: the records review, the three-year reanalysis, the FDA registration renewal, and food hygiene training with a written test.",
  audience: "For food facilities under 21 CFR part 117",
  signedBy: "your own preventive controls qualified individual",
  pricing: {
    counted: "facilities",
    tiers: [
      { upTo: 1, monthlyCents: 199_00 },
      { upTo: 3, monthlyCents: 499_00 },
    ],
    basis: "One flat price by the number of facilities. No setup fee.",
  },
  unit: { singular: "facility", plural: "facilities", detail: "Address (optional)" },
  duties: [
    duty({
      key: "records-review",
      scope: "unit",
      name: "Review of monitoring and corrective action records",
      cite: "21 CFR 117.165(a)(4)",
      url: ecfr(21, "117.165"),
      schedule: every(7, "days"),
      who: "The preventive controls qualified individual, or someone they oversee",
      attest: "I am the preventive controls qualified individual, or work under their oversight, and I reviewed, dated and signed the monitoring and corrective action records made since the last review.",
      note: "Within 7 working days after the records are made, unless a written justification sets a longer time.",
    }),
    duty({
      key: "reanalysis",
      scope: "unit",
      name: "Reanalysis of the food safety plan",
      cite: "21 CFR 117.170",
      url: ecfr(21, "117.170"),
      schedule: every(36),
      who: "The preventive controls qualified individual",
      attest: "I am the preventive controls qualified individual, and I performed or oversaw this reanalysis of the food safety plan.",
      note: "At least every three years, and sooner after a significant change, new information about a hazard, an unanticipated problem, or a control found ineffective.",
    }),
    duty({ key: "registration", scope: "unit", name: "Renew the FDA food facility registration", cite: "21 CFR 1.230", url: ecfr(21, "1.230"), schedule: yearly(12, 31, "even"), who: "The owner, operator or agent in charge", note: "Renewed between October 1 and December 31 of each even-numbered year." }),
    duty({ key: "haccp", scope: "unit", name: "Yearly reassessment of the seafood HACCP plan", cite: "21 CFR 123.8(a)", url: ecfr(21, "123.8"), schedule: every(12), who: "A person trained in HACCP", note: "Fish and fishery products only. Mark it not applicable otherwise." }),
  ],
  courses: [
    course({
      key: "food-hygiene",
      name: "Food hygiene and food safety",
      cite: "21 CFR 117.4(b)(2)",
      url: ecfr(21, "117.4"),
      months: 12,
      basis: "default",
      who: "The supervisor responsible for the training",
      attest: "{name} received training in food hygiene and food safety suited to their duties, including employee health and personal hygiene, and took this test.",
      note: "Everyone who handles food, and their supervisors, must have this training, and a record of it must be kept (21 CFR 117.4(d)). The rule sets no interval; this desk asks yearly.",
      questions: [
        q("fs-1", "You have a stomach illness and are due to work on the packing line. What does the rule require?", ["Tell your supervisor, and stay out of any work where food could be contaminated", "Work as usual and wash your hands more often", "Wear two pairs of gloves", "Take medicine and say nothing"], "Anyone with an illness that could contaminate food must be excluded from those operations, and staff must report such conditions to their supervisors.", "21 CFR 117.10(a)"),
        q("fs-2", "When must you wash your hands?", ["Before starting work, after each absence from the work station, and any time they may have become soiled", "Only at the start of the shift", "Only after using the restroom", "Only if they look dirty"], "The rule lists each of these times.", "21 CFR 117.10(b)(3)"),
        q("fs-3", "You have a small cut on your hand. Can you handle food?", ["Only if it is adequately covered, for example by an impermeable cover", "Yes, with no covering", "No, never until it has healed", "Only if you work faster"], "An open lesion excludes a person unless it is adequately covered.", "21 CFR 117.10(a)"),
        q("fs-4", "What does the rule say about jewelry?", ["Remove unsecured jewelry and other objects that could fall into food or equipment", "Any jewelry is fine if it is clean", "Only watches must come off", "Jewelry is required to be gold"], "Unsecured jewelry must be removed, and hand jewelry that cannot be sanitized must be removed or covered when handling food by hand.", "21 CFR 117.10(b)(4)"),
        q("fs-5", "How must gloves be kept if you use them?", ["Intact, clean and sanitary", "On for the whole shift without changing", "Loose, so they are easy to remove", "Washed and reused the next day in every case"], "Gloves used in food handling must be maintained in an intact, clean and sanitary condition.", "21 CFR 117.10(b)(5)"),
        q("fs-6", "Where may you eat, chew gum, drink or use tobacco?", ["Only in areas away from exposed food and from where equipment or utensils are washed", "At your work station, if you are careful", "Anywhere in the building", "Only next to the hand sink"], "These are confined to areas other than where food may be exposed or equipment or utensils are washed.", "21 CFR 117.10(b)(8)"),
        q("fs-7", "Where do your coat, bag and phone go?", ["In an area away from exposed food and from where equipment or utensils are washed", "On the edge of the work table", "On top of ingredient boxes", "Inside a clean mixing bowl"], "Clothing and personal belongings must be stored away from exposed food and utensil washing areas.", "21 CFR 117.10(b)(7)"),
        q("fs-8", "Why does the rule require outer garments suited to your work?", ["To protect against allergen cross-contact and contamination of food", "So that everyone looks the same", "To keep you warm", "It does not; any clothing will do"], "Outer garments must protect against allergen cross-contact and against contamination of food, food-contact surfaces and packaging.", "21 CFR 117.10(b)(1)"),
        q("fs-9", "What does the rule say about hair?", ["Wear an effective hair restraint, such as a net, cap or beard cover, where appropriate", "Hair restraints are only for visitors", "Long hair must be cut", "Nothing"], "Hair nets, headbands, caps, beard covers or other effective restraints are to be worn where appropriate.", "21 CFR 117.10(b)(6)"),
        q("fs-10", "Does your employer have to keep a record that you were trained?", ["Yes", "No", "Only if an inspector asks first", "Only for managers"], "Records that document the required food hygiene and food safety training must be established and maintained.", "21 CFR 117.4(d)"),
      ],
    }),
  ],
  doesNot: ["Write or validate your food safety plan. That is the work of your preventive controls qualified individual.", "Hold your monitoring records. It records that the review was done, by whom and when.", ...COMMON_LIMITS],
  reviewed: "21 CFR 1.230, 117.4, 117.10, 117.165, 117.170 and 123.8 were read in December 2026. The test questions follow 117.4 and 117.10. No food safety practitioner has reviewed them.",
};
