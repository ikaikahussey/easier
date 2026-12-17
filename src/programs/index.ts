import { part120Enabled } from "./part-120/service";
import { part135Enabled } from "./part-135/service";

/**
 * Programs are ongoing compliance desks an organization runs itself. Unlike products
 * (src/products), they have no engagement, quote, draft, or reviewer: the client's own
 * responsible official enters facts and signs.
 */
export interface ProgramDefinition {
  slug: string;
  /** Brand line, e.g. "Easier Compliance". */
  line: string;
  name: string;
  tagline: string;
  /** Who is responsible for the work, shown where products show the reviewer credential. */
  signedBy: string;
  status: "live" | "beta";
  href: (orgId: string) => string;
  /** A public page that describes the program, when it has one. */
  publicHref?: string;
  enabled: () => boolean;
}

export const PROGRAMS: ProgramDefinition[] = [
  {
    slug: "part-120",
    line: "Easier Compliance",
    name: "Part 120 Compliance Desk",
    tagline: "Run an FAA drug and alcohol testing program: clearance before duty, random draws, event clocks, records, and a self-audit.",
    signedBy: "your own designated employer representative",
    status: "beta",
    href: (orgId) => `/p120/${orgId}`,
    publicHref: "/part-120",
    enabled: part120Enabled,
  },
  {
    slug: "part-135",
    line: "Easier Compliance",
    name: "Part 135 Currency Desk",
    tagline: "Track each pilot's checks, recurrent training and medical: what is overdue, in its grace month, or due next.",
    signedBy: "your own director of operations or chief pilot",
    status: "beta",
    href: (orgId) => `/p135/${orgId}`,
    enabled: part135Enabled,
  },
];

/** Programs switched on for this deployment. */
export const activePrograms = () => PROGRAMS.filter((p) => p.enabled());
