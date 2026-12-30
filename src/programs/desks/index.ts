import { adviserCompliance } from "./definitions/adviser-compliance";
import { certifiedPayroll } from "./definitions/certified-payroll";
import { charityRegistrations } from "./definitions/charity-registrations";
import { cmmc } from "./definitions/cmmc";
import { condo } from "./definitions/condo";
import { crewTesting } from "./definitions/crew-testing";
import { driverFiles } from "./definitions/driver-files";
import { foodSafety } from "./definitions/food-safety";
import { injuryLog } from "./definitions/injury-log";
import { officeSafety } from "./definitions/office-safety";
import { rentalTax } from "./definitions/rental-tax";
import { safeguards } from "./definitions/safeguards";
import { singleAudit } from "./definitions/single-audit";
import { tankInspections } from "./definitions/tank-inspections";
import { telecomFilings } from "./definitions/telecom-filings";
import { unclaimedProperty } from "./definitions/unclaimed-property";
import { waterSystem } from "./definitions/water-system";
import type { DeskDefinition } from "./types";

/**
 * Every definition-driven desk, in the order the services were ranked in December 2026.
 * A desk is offered only when `DESKS_ENABLED` names its slug, so adding one here changes
 * nothing on the site until that variable is set.
 */
export const DESKS: DeskDefinition[] = [
  safeguards,
  driverFiles,
  tankInspections,
  injuryLog,
  condo,
  cmmc,
  foodSafety,
  charityRegistrations,
  adviserCompliance,
  telecomFilings,
  officeSafety,
  certifiedPayroll,
  rentalTax,
  unclaimedProperty,
  singleAudit,
  waterSystem,
  crewTesting,
];

export const findDesk = (slug: string): DeskDefinition | undefined => DESKS.find((d) => d.slug === slug);

/**
 * `DESKS_ENABLED` is a comma-separated list of slugs, or `all`. Unset, no desk is offered:
 * its pages answer "not found" and it is absent from the home page.
 */
export function deskEnabled(slug: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const listed = (env.DESKS_ENABLED ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return listed.includes("all") || listed.includes(slug);
}

/** The definition behind an address, only while the desk is switched on. */
export const liveDesk = (slug: string, env: NodeJS.ProcessEnv = process.env): DeskDefinition | undefined => {
  const def = findDesk(slug);
  return def && deskEnabled(slug, env) ? def : undefined;
};
