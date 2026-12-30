import { deskEnabled, DESKS } from "./desks";
import { part120Enabled } from "./part-120/service";
import { part135Enabled } from "./part-135/service";
import type { ProgramPricing } from "./pricing";

/**
 * Programs are ongoing compliance desks an organization runs itself. Unlike products
 * (src/products), they have no engagement, quote, draft, or reviewer: the client's own
 * responsible official enters facts and signs.
 */
export interface ProgramDefinition {
  /** Also the public address: /part-120 describes the desk and /part-120/desk is its trial. */
  slug: string;
  /** Brand line, e.g. "Easier Compliance". */
  line: string;
  name: string;
  tagline: string;
  /** Who is responsible for the work, shown where products show the reviewer credential. */
  signedBy: string;
  status: "live" | "beta";
  pricing: ProgramPricing;
  href: (orgId: string) => string;
  enabled: () => boolean;
  /** How an access request from this program's page is filed on the waitlist. Aviation when absent. */
  waitlist?: "aviation" | "small_business" | "nonprofit";
}

export const PROGRAMS: ProgramDefinition[] = [
  {
    slug: "part-120",
    line: "Easier Compliance",
    name: "Part 120 Compliance Desk",
    tagline: "Run an FAA drug and alcohol testing program: clearance before duty, random draws, event clocks, records, and a self-audit.",
    signedBy: "your own designated employer representative",
    status: "beta",
    pricing: {
      counted: "covered employees",
      tiers: [
        { upTo: 10, monthlyCents: 99_00 },
        { upTo: 50, monthlyCents: 249_00 },
      ],
    },
    href: (orgId) => `/p120/${orgId}`,
    enabled: part120Enabled,
  },
  {
    slug: "part-135",
    line: "Easier Compliance",
    name: "Part 135 Currency Desk",
    tagline: "Give the written knowledge test, record flight checks, and walk each pilot through what is due next.",
    signedBy: "your own director of operations or chief pilot",
    status: "beta",
    pricing: {
      counted: "pilots",
      tiers: [
        { upTo: 10, monthlyCents: 49_00 },
        { upTo: 25, monthlyCents: 99_00 },
      ],
    },
    href: (orgId) => `/p135/${orgId}`,
    enabled: part135Enabled,
  },
  // Desks built from a definition (src/programs/desks). Each is off unless DESKS_ENABLED names it.
  ...DESKS.map(
    (d): ProgramDefinition => ({
      slug: d.slug,
      line: "Easier Compliance",
      name: d.name,
      tagline: d.tagline,
      signedBy: d.signedBy,
      status: "beta",
      pricing: d.pricing,
      href: (orgId) => `/d/${d.slug}/${orgId}`,
      enabled: () => deskEnabled(d.slug),
      waitlist: d.slug === "charity-registrations" || d.slug === "single-audit" ? "nonprofit" : "small_business",
    }),
  ),
];

export function getProgram(slug: string): ProgramDefinition {
  const p = PROGRAMS.find((x) => x.slug === slug);
  if (!p) throw new Error(`Unknown program: ${slug}`);
  return p;
}

/** Programs switched on for this deployment. */
export const activePrograms = () => PROGRAMS.filter((p) => p.enabled());
