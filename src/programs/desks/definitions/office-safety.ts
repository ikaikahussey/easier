import type { DeskDefinition } from "../types";
import { byDefault, COMMON_LIMITS, course, duty, ecfr, every, q } from "./helpers";

const BBP = ecfr(29, "1910.1030");
const PRIVACY = ecfr(45, "164.530");

/**
 * A dental or medical office's yearly safety and privacy duties. 29 CFR 1910.1030 and
 * 45 CFR 164.308, 164.404, 164.502(b) and 164.530 were read in December 2026.
 */
export const officeSafety: DeskDefinition = {
  slug: "office-safety",
  name: "Dental and Medical Office Desk",
  tagline: "Keep an office's exposure control plan, bloodborne pathogens training and patient privacy training current, with written tests for staff.",
  audience: "For dental and medical offices under 29 CFR 1910.1030 and 45 CFR part 164",
  signedBy: "your own dentist, physician or office manager",
  pricing: {
    counted: "staff",
    tiers: [
      { upTo: 15, monthlyCents: 50_00 },
      { upTo: 50, monthlyCents: 120_00 },
    ],
    basis: "One flat price per office. No setup fee.",
  },
  duties: [
    duty({
      key: "exposure-plan",
      name: "Review and update the Exposure Control Plan",
      cite: "29 CFR 1910.1030(c)(1)(iv)",
      url: BBP,
      schedule: every(12),
      who: "The employer",
      attest: "The Exposure Control Plan was reviewed and updated, including for new or changed tasks and for safer medical devices.",
      note: "At least once a year, and whenever tasks or procedures change.",
    }),
    byDefault({ key: "risk-analysis", name: "Security risk analysis of electronic patient information", cite: "45 CFR 164.308(a)(1)(ii)(A)", url: ecfr(45, "164.308"), schedule: every(12), who: "The security official", note: "Required, with no interval set. This desk asks yearly." }),
    byDefault({ key: "evaluation", name: "Evaluation of the security safeguards", cite: "45 CFR 164.308(a)(8)", url: ecfr(45, "164.308"), schedule: every(12), who: "The security official", note: "The rule says periodic. This desk asks yearly." }),
  ],
  courses: [
    course({
      key: "bloodborne-pathogens",
      name: "Bloodborne pathogens",
      cite: "29 CFR 1910.1030(g)(2)",
      url: BBP,
      months: 12,
      who: "The person who conducted the training",
      attest: "I conducted {name}'s training session and know the subject as it applies to this workplace. They had the chance to ask me questions, and this test was part of the session.",
      note: "Due when someone is first assigned to work with exposure and at least yearly after. A written test alone is not enough: the rule requires a chance for questions and answers with the person conducting the session. Keep the record three years.",
      perTest: 10,
      questions: [
        q("bp-1", "What do universal precautions mean?", ["Treating all human blood and certain body fluids as if they were infectious", "Wearing gloves only with patients known to be infected", "Washing hands once a day", "Asking each patient whether they are infectious"], "Universal precautions must be observed to prevent contact with blood or other potentially infectious materials.", "29 CFR 1910.1030(d)(1)"),
        q("bp-2", "When must you wash your hands after taking off gloves?", ["Immediately, or as soon as feasible", "At the end of the day", "Only if the gloves tore", "There is no need after wearing gloves"], "Employers must ensure employees wash their hands immediately or as soon as feasible after removing gloves or other protective equipment.", "29 CFR 1910.1030(d)(2)(v)"),
        q("bp-3", "What is the rule on a used needle?", ["Do not bend, recap or remove it unless there is no feasible alternative or the procedure requires it, and never shear or break it", "Recap it with two hands every time", "Bend it so that it cannot be reused", "Break it off before disposal"], "Contaminated needles and sharps must not be bent, recapped or removed except as the standard allows, and shearing or breaking them is prohibited.", "29 CFR 1910.1030(d)(2)(vii)"),
        q("bp-4", "May you eat, drink, apply lip balm or handle contact lenses in a work area where exposure is likely?", ["No", "Yes, between patients", "Only drinks with lids", "Only lip balm"], "These are prohibited in work areas where there is a reasonable likelihood of occupational exposure.", "29 CFR 1910.1030(d)(2)(ix)"),
        q("bp-5", "May disposable gloves be washed and used again?", ["No", "Yes, once", "Yes, if washed with disinfectant", "Yes, if they look clean"], "Disposable gloves must not be washed or decontaminated for re-use.", "29 CFR 1910.1030(d)(3)(ix)"),
        q("bp-6", "Your disposable glove tears during a procedure. What do you do?", ["Replace it as soon as practical", "Finish the day with it", "Tape it", "Turn it inside out"], "Disposable gloves must be replaced as soon as practical when contaminated, torn or punctured.", "29 CFR 1910.1030(d)(3)(ix)"),
        q("bp-7", "What must a sharps container be?", ["Closable, puncture resistant, leakproof on the sides and bottom, and labeled or color-coded", "Any open box", "A cardboard carton lined with a bag", "Glass, so the contents can be seen"], "Contaminated sharps go immediately, or as soon as feasible, into containers with these four features.", "29 CFR 1910.1030(d)(4)(iii)"),
        q("bp-8", "Who pays for the protective equipment the work requires?", ["The employer provides it at no cost to the employee", "Each employee buys their own", "The patient", "The cost is split"], "When there is occupational exposure, the employer must provide appropriate personal protective equipment at no cost to the employee.", "29 CFR 1910.1030(d)(3)(i)"),
        q("bp-9", "You decide not to take the hepatitis B vaccine your employer offers. What does the rule require?", ["That you sign the declination statement", "That you leave the job", "That you pay a fee", "Nothing"], "The employer must make the vaccine available to employees with occupational exposure, and those who decline sign a statement.", "29 CFR 1910.1030(f)(2)(iv)"),
        q("bp-10", "You are stuck by a used needle. What happens next?", ["Report it. The employer must make a confidential medical evaluation and follow-up available to you immediately", "Wait a week to see whether you feel ill", "Nothing, if the bleeding stops", "Finish the shift, then decide"], "Following a report of an exposure incident, the employer must make a confidential medical evaluation and follow-up immediately available.", "29 CFR 1910.1030(f)(3)"),
        q("bp-11", "How often must this training be given?", ["When you are first assigned to work with exposure, and at least once a year after", "Once in a career", "Every five years", "Only after an exposure incident"], "Training is provided at initial assignment and at least annually thereafter.", "29 CFR 1910.1030(g)(2)(ii)"),
        q("bp-12", "How long does the employer keep the record of this training?", ["Three years from the date of the training", "One month", "Until you leave", "It keeps none"], "Training records are maintained for three years from the date the training occurred.", "29 CFR 1910.1030(h)(2)(ii)"),
      ],
    }),
    course({
      key: "patient-privacy",
      name: "Patient privacy and security",
      cite: "45 CFR 164.530(b)",
      url: PRIVACY,
      months: 12,
      basis: "default",
      who: "The privacy official",
      attest: "{name} was trained on our privacy and security policies and procedures as their work requires, and took this test.",
      note: "Every member of the workforce must be trained on the office's own policies: new people within a reasonable time after joining, and anyone affected when a policy changes. The rule sets no yearly interval; this desk asks yearly. Keep the record six years.",
      questions: [
        q("pp-1", "How much patient information should you use or share for a task that is not treatment?", ["The minimum necessary to do it", "The whole chart, to be safe", "Whatever is easiest to copy", "As much as the person asks for"], "Reasonable efforts must be made to limit protected health information to the minimum necessary for the purpose.", "45 CFR 164.502(b)"),
        q("pp-2", "Does the minimum necessary limit apply when another provider asks for information to treat the patient?", ["No. Disclosures to a provider for treatment are outside that limit", "Yes, always", "Only on weekdays", "Only for dental records"], "The standard does not apply to disclosures to or requests by a health care provider for treatment.", "45 CFR 164.502(b)(2)"),
        q("pp-3", "Who do you go to with a privacy question or a patient's complaint?", ["The privacy official or the contact person the office has designated", "Any coworker", "The patient's employer", "Nobody. Complaints are not taken"], "The office must designate a privacy official and a contact person or office to receive complaints.", "45 CFR 164.530(a)"),
        q("pp-4", "You think patient records were sent to the wrong person. What do you do?", ["Tell the privacy official at once", "Wait to see whether anyone notices", "Ask the recipient to delete it and tell no one", "Mention it at the yearly review"], "Patients must be notified of a breach without unreasonable delay and no later than 60 calendar days after it is discovered, so the office has to know right away.", "45 CFR 164.404(b)"),
        q("pp-5", "What can happen to a member of the workforce who breaks the office's privacy policies?", ["The office must apply sanctions", "Nothing", "Only the patient can respond", "The policy is simply rewritten"], "A covered entity must have and apply appropriate sanctions against workforce members who fail to comply.", "45 CFR 164.530(e)"),
        q("pp-6", "What kinds of safeguards must the office keep to protect patient information?", ["Administrative, technical and physical", "Only locks on doors", "Only passwords", "None are required"], "Appropriate administrative, technical and physical safeguards are required.", "45 CFR 164.530(c)"),
        q("pp-7", "When must a new member of the workforce be trained?", ["Within a reasonable time after joining", "After one year", "Only if they ask", "Never, if they have worked elsewhere"], "Each new member of the workforce is trained within a reasonable period after joining.", "45 CFR 164.530(b)(2)"),
        q("pp-8", "How long must the office keep its record that you were trained?", ["Six years", "Six weeks", "Until the next training", "It need not keep one"], "Required documentation is kept six years from when it was created or last in effect, whichever is later.", "45 CFR 164.530(j)"),
        q("pp-9", "Which of these does the security rule list under security awareness and training?", ["Password management, log-in monitoring, protection from malicious software, and security reminders", "Typing speed", "Billing codes", "Appointment scheduling"], "These are the four implementation specifications under the security awareness and training standard.", "45 CFR 164.308(a)(5)"),
        q("pp-10", "A patient files a privacy complaint. May the office retaliate against them?", ["No", "Yes, by refusing future care", "Yes, by charging a fee", "Only with a manager's approval"], "The rule's standard is to refrain from intimidating or retaliatory acts.", "45 CFR 164.530(g)"),
      ],
    }),
  ],
  doesNot: [
    "Conduct your bloodborne pathogens session. The rule requires a knowledgeable person who can answer questions (29 CFR 1910.1030(g)(2)(vii)(N)); the written test supports that session and does not replace it.",
    "Hold patient information, vaccination records or the sharps injury log. Enter no patient or medical details here.",
    ...COMMON_LIMITS,
  ],
  reviewed: "29 CFR 1910.1030 and 45 CFR 164.308, 164.404, 164.502(b) and 164.530 were read in December 2026. State dental and medical board rules, radiation rules and waste rules were not; add them as your own deadlines. The test questions follow the text read. No safety or privacy practitioner has reviewed them.",
};
