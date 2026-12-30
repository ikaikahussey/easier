import type { Cents } from "./money";

/**
 * One-time work sold at a flat price and paid for online before it starts. Unlike a product
 * (src/products) there is no engagement in the app, and unlike a program (src/programs) nothing
 * recurs: the customer pays once, sends what the work needs, and gets a written result.
 */
export interface Offer {
  /** Also the public address: /pay/<slug>. */
  slug: string;
  name: string;
  /** Who it is for, shown above the title. */
  audience: string;
  summary: string;
  priceCents: Cents;
  /** Who is counted for the price, in the plural, e.g. "pilots". */
  counted: string;
  /** The largest headcount the price covers. Above it, we quote. */
  upTo: number;
  /** What the written result covers. */
  covers: string[];
  /** What the customer does after paying. */
  next: string[];
  /** What the work does not do or decide. */
  limits: string[];
}

export const OFFERS: Offer[] = [
  {
    slug: "part-135-review",
    name: "Part 135 pilot records review",
    audience: "For operators under 14 CFR part 135",
    summary: "We review your pilot records and give you a short written report of what is current, due or missing for each pilot.",
    priceCents: 299_00,
    counted: "pilots",
    upTo: 10,
    covers: ["Knowledge tests", "Competency checks", "Instrument proficiency checks", "Line checks", "Recurrent training", "Medical expiry dates"],
    next: [
      "Send us a list with each pilot's initials, whether they fly as PIC or SIC, and the date each item was last completed.",
      "For medicals, send only the expiry date. Please do not send medical records or certificate numbers.",
      "We send you the written report.",
    ],
    limits: [
      "The report works from the dates you give us.",
      "Your training program and operations specifications still govern.",
      "Your director of operations or chief pilot still decides who may fly.",
    ],
  },
];

export const getOffer = (slug: string): Offer | undefined => OFFERS.find((o) => o.slug === slug);

/** "One time, for up to 10 pilots." */
export const offerTerms = (o: Offer): string => `One time, for up to ${o.upTo} ${o.counted}. No subscription and nothing to install.`;
