import type { DeskDefinition } from "../types";
import { byDefault, COMMON_LIMITS, course, cycle, duty, ecfr, every, q, unchecked } from "./helpers";

/**
 * Underground storage tanks: the walkthrough inspections, the three-year tests and operator
 * training. 40 CFR 280.35, 280.36, 280.40(a)(3), 280.242 and 280.245 were read in December 2026.
 * States run this program and many add their own rules, which were not read.
 */
export const tankInspections: DeskDefinition = {
  slug: "tank-inspections",
  name: "Fuel Tank Desk",
  tagline: "Record each site's 30-day and yearly walkthrough inspections, the three-year equipment tests, and train and test your Class C operators.",
  audience: "For owners and operators of underground fuel tanks under 40 CFR part 280",
  signedBy: "your own Class A or Class B operator",
  pricing: {
    counted: "sites",
    tiers: [
      { upTo: 1, monthlyCents: 79_00 },
      { upTo: 3, monthlyCents: 237_00 },
      { upTo: 10, monthlyCents: 790_00 },
    ],
    basis: "One flat price by the number of sites. No setup fee.",
  },
  unit: { singular: "site", plural: "sites", detail: "Address or facility number (optional)" },
  duties: [
    duty({
      key: "walk-30",
      scope: "unit",
      name: "30-day walkthrough: spill prevention and release detection equipment",
      cite: "40 CFR 280.36(a)(1)(i)",
      url: ecfr(40, "280.36"),
      schedule: every(30, "days"),
      who: "The person who walked the site",
      attest: "I checked the spill prevention equipment and the release detection equipment and its records, and wrote down each area checked, whether it was acceptable, and any action taken.",
      note: "A site that takes deliveries less often than every 30 days may check its spill prevention equipment before each delivery instead. Keep each record one year.",
    }),
    duty({
      key: "walk-year",
      scope: "unit",
      name: "Yearly walkthrough: containment sumps and hand-held release detection equipment",
      cite: "40 CFR 280.36(a)(1)(ii)",
      url: ecfr(40, "280.36"),
      schedule: every(12),
      who: "The person who walked the site",
      attest: "I checked the containment sumps and the hand-held release detection equipment, and wrote down each area checked, whether it was acceptable, and any action taken.",
    }),
    duty({ key: "detection-test", scope: "unit", name: "Yearly test of release detection equipment", cite: "40 CFR 280.40(a)(3)", url: ecfr(40, "280.40"), schedule: every(12), who: "A qualified tester", note: "Tank gauge and controllers, probes and sensors, line leak detectors, vacuum pumps and pressure gauges." }),
    duty({ key: "spill-test", scope: "unit", name: "Spill prevention equipment and containment sump test", cite: "40 CFR 280.35(a)(1)", url: ecfr(40, "280.35"), schedule: every(36), who: "A qualified tester", note: "Not needed for double-walled equipment whose two walls are both monitored. Keep the record three years." }),
    duty({ key: "overfill", scope: "unit", name: "Overfill prevention equipment inspection", cite: "40 CFR 280.35(a)(2)", url: ecfr(40, "280.35"), schedule: every(36), who: "A qualified tester", note: "Keep the record three years." }),
    byDefault({ key: "operator-list", scope: "unit", name: "Check the list of designated Class A, B and C operators", cite: "40 CFR 280.245", url: ecfr(40, "280.245"), schedule: every(12), who: "The Class A operator", note: "The list must name every operator now designated, with class, the date each assumed duties and their training dates. The rule sets no review interval." }),
    unchecked({ key: "state-registration", scope: "unit", name: "State tank registration or fee", cite: "State tank program", schedule: cycle(12), who: "The owner", note: "Enter the date your state sets." }),
  ],
  courses: [
    course({
      key: "class-c",
      name: "Class C operator",
      cite: "40 CFR 280.242(c)",
      url: ecfr(40, "280.242"),
      months: 12,
      basis: "default",
      who: "A Class A or Class B operator",
      attest: "I am a designated Class A or Class B operator. I trained {name} on this site's emergency procedures and alarms, and this test evaluated what they learned.",
      note: "A Class C operator must be trained by a Class A or B operator, complete a training program or pass a comparable examination, and the training must be evaluated. The section read sets no repeat interval; this desk asks yearly, and your state may set its own.",
      perTest: 8,
      questions: [
        q("ut-1", "What must a Class C operator be trained to do?", ["Take the right action when a spill, a release or an alarm happens, including notifying the right authorities", "Repair leak detection equipment", "Test tank tightness", "File the tank's registration"], "The rule requires Class C training in responding to emergencies or alarms caused by spills or releases, including notifying the appropriate authorities.", "40 CFR 280.242(c)"),
        q("ut-2", "Fuel is spraying from a dispenser and will not stop. What do you do first?", ["Use the emergency shutoff to stop the flow of fuel", "Finish serving the customers in line", "Hose the fuel toward the storm drain", "Wait for the next shift to handle it"], "Stopping the flow comes first. Then keep people and ignition sources away and call for help as your site's procedure says."),
        q("ut-3", "A spill is spreading and you cannot contain it. Who do you call?", ["Emergency responders, then the Class A or B operator named in our procedure", "Nobody, until the manager's next visit", "The fuel supplier's sales office", "A coworker who is off duty"], "The rule's training covers notifying the appropriate authorities. Your site's posted procedure names who else to call.", "40 CFR 280.242(c)"),
        q("ut-4", "The tank monitor's alarm is sounding. What do you do?", ["Follow the posted alarm procedure and report it to the Class A or B operator", "Silence it and carry on", "Unplug the monitor", "Wait to see whether it stops by itself"], "An alarm can mean a release. Class C operators are trained to respond to alarms, not to ignore or silence them.", "40 CFR 280.242(c)"),
        q("ut-5", "Fuel has run toward a storm drain. What should you never do?", ["Wash it down the drain with water", "Block the drain with absorbent", "Keep people away", "Call for help"], "Washing fuel into a drain spreads the release. Contain it with absorbent and call for help."),
        q("ut-6", "A customer says they smell strong fuel vapors near the tank pad. What do you do?", ["Treat it as a possible release: keep ignition sources away and report it at once", "Tell them it is normal", "Light a match to check", "Ignore it unless a second customer says so"], "Vapors can be a sign of a release. Report it under your site's procedure."),
        q("ut-7", "What qualifies someone as a Class C operator under the federal rule?", ["Training by a Class A or B operator, a training program, or passing a comparable examination", "Nothing. Class C needs no training", "Working one full shift alone", "Reading the fuel supplier's brochure"], "Each designated Class C operator must be trained by a Class A or B operator, complete a training program, or pass a comparable examination, and the training must evaluate their knowledge.", "40 CFR 280.242(c)"),
        q("ut-8", "During a delivery, fuel starts coming out of the fill pipe. What do you do?", ["Have the driver stop the delivery at once and follow the spill procedure", "Let the driver finish, then clean up", "Leave the area and say nothing", "Open the dispensers to lower the tank level"], "An overfill is a spill. Stop the delivery and respond as your site's procedure says."),
      ],
    }),
  ],
  doesNot: [
    "Serve as your Class A or Class B operator. Whether an outside company may is decided by your state.",
    "Test equipment. It records that a qualified tester did, and when.",
    "Cover your state's own tank rules. Add its deadlines as your own.",
    ...COMMON_LIMITS,
  ],
  reviewed: "40 CFR 280.35, 280.36, 280.40(a)(3), 280.242 and 280.245 were read in December 2026. State tank rules were not read. Only the test questions that cite a rule follow its text; the others are general practice for a starter test, to be replaced by your site's own procedures. No tank compliance practitioner has reviewed them.",
};
