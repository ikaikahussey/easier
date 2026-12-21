/**
 * A self-check for owners of underground fuel tanks, for the demand-test page at /fuel-tanks.
 * No desk stands behind it: this is not a program, so it is not in the registry (src/programs/index.ts).
 *
 * Questions paraphrase the federal rules in 40 CFR part 280, checked against published text in
 * December 2026 and not yet reviewed by a tank compliance practitioner. States run their own
 * programs and may ask for more. Fixed rules only; no model is called.
 */
export const FUEL_TANKS = { slug: "fuel-tanks", name: "Fuel tank page (demand test)" };

export const ANSWERS = { yes: "Yes", no: "No", unsure: "Not sure", na: "Does not apply" } as const;
export type Answer = keyof typeof ANSWERS;

export interface Question {
  id: string;
  ask: string;
  /** What the rule asks for, shown when the answer is not yes. */
  rule: string;
  cite: string;
  /** Some sites do not have this equipment. */
  mayNotApply?: boolean;
}

export const QUESTIONS: Question[] = [
  {
    id: "monthly",
    ask: "In the past 30 days, did someone check the spill and leak detection equipment and write it down?",
    rule: "A walkthrough of spill prevention and release detection equipment at least every 30 days, with a written record kept for one year. Sites with less frequent deliveries may check spill equipment before each delivery.",
    cite: "40 CFR 280.36",
  },
  {
    id: "annual",
    ask: "In the past 12 months, did someone check the containment sumps and hand-held gauging equipment?",
    rule: "A yearly walkthrough of containment sumps and hand-held release detection equipment, with a written record kept for one year.",
    cite: "40 CFR 280.36",
    mayNotApply: true,
  },
  {
    id: "monitoring",
    ask: "Are the tanks monitored for leaks at least every 30 days, with the past year's results on file?",
    rule: "Tanks are generally monitored for releases at least every 30 days, and the results are kept for at least one year.",
    cite: "40 CFR 280.41 and 280.45",
  },
  {
    id: "detection-test",
    ask: "Was the leak detection equipment, line leak detectors included, tested in the past 12 months?",
    rule: "A yearly test that release detection equipment works, with results kept for three years.",
    cite: "40 CFR 280.40 and 280.45",
  },
  {
    id: "spill-test",
    ask: "Were spill buckets, and any sumps used to monitor piping, tested for leaks in the past three years?",
    rule: "A tightness test at least every three years, unless the equipment is double-walled and both walls are monitored. Records are kept for three years.",
    cite: "40 CFR 280.35",
  },
  {
    id: "overfill",
    ask: "Was the overfill prevention equipment inspected in the past three years?",
    rule: "An inspection at least every three years that the equipment is set to activate at the right level and does. Records are kept for three years.",
    cite: "40 CFR 280.35",
  },
  {
    id: "corrosion",
    ask: "If metal tanks or piping have cathodic protection, was it tested in the past three years?",
    rule: "A test at least every three years. Impressed current systems also need an inspection every 60 days.",
    cite: "40 CFR 280.31",
    mayNotApply: true,
  },
  {
    id: "operators",
    ask: "Does the site have named Class A, B, and C operators, with their training records on file?",
    rule: "Each class of operator is named and trained, and the list and training records are kept for as long as they serve.",
    cite: "40 CFR 280.241 to 280.245",
  },
  {
    id: "financial",
    ask: "Do you have current proof that you can pay for a leak, such as insurance or state fund coverage?",
    rule: "Evidence of each financial assurance mechanism in use, kept at the site or your place of work.",
    cite: "40 CFR 280.111",
  },
  {
    id: "on-hand",
    ask: "If an inspector asked today, could you produce these records?",
    rule: "Records are kept at the site, or at a readily available place and provided on request.",
    cite: "40 CFR 280.34",
  },
];

export type Answers = Record<string, Answer>;

export interface SelfCheckResult {
  gaps: Question[];
  unsure: Question[];
  /** Answered yes. */
  inPlace: number;
  /** Questions that apply to this site. */
  applies: number;
}

/** Reads the form. A question with no usable answer is returned in `missing`. */
export function readAnswers(get: (name: string) => unknown): { answers: Answers; missing: number } {
  const answers: Answers = {};
  for (const q of QUESTIONS) {
    const v = get(q.id);
    if (typeof v === "string" && Object.hasOwn(ANSWERS, v) && (v !== "na" || q.mayNotApply)) answers[q.id] = v as Answer;
  }
  return { answers, missing: QUESTIONS.length - Object.keys(answers).length };
}

export function selfCheck(answers: Answers): SelfCheckResult {
  const having = (a: Answer) => QUESTIONS.filter((q) => answers[q.id] === a);
  return { gaps: having("no"), unsure: having("unsure"), inPlace: having("yes").length, applies: QUESTIONS.length - having("na").length };
}
