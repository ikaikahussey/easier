import { eq } from "drizzle-orm";
import { COMPANY_FIELDS, companyFields, type CompanyDetails, type CompanyField } from "../company";
import { findOperator, sameCompany, type AirOperator, type AirOperatorList } from "../connectors/air-operators";
import { withTenant } from "../db/client";
import { organizations } from "../db/schema";
import type { OrgProfile } from "../product";
import { ForbiddenError, getDeps, NotFoundError, principal, ValidationError, type Actor } from "./context";
import { companyName, isTrial, updateTrial, type TrialHeader, type TrialVisitor } from "./trials";

const listAirOperators = async (): Promise<AirOperatorList | undefined> => getDeps().airOperators?.list();

const fromOperator = (o: AirOperator, asOf?: string): CompanyDetails => ({
  listedName: o.name,
  certificate: o.certificate,
  parts: o.parts,
  office: o.office,
  aircraft: o.aircraft,
  source: "faa",
  asOf,
  lookup: "found",
});

/** Public details for a company name: filled in on an exact match, otherwise the close names to choose from. */
export async function lookUpCompany(name: string): Promise<CompanyDetails> {
  const list = await listAirOperators();
  if (!list) return { lookup: "unavailable" };
  const { match, similar } = findOperator(list.operators, name);
  if (match) return fromOperator(match, list.asOf);
  return similar.length ? { lookup: "similar", similar: similar.map((o) => ({ name: o.name, certificate: o.certificate })) } : { lookup: "none" };
}

type Who = Actor | TrialVisitor;
type Current = { name?: string; details?: CompanyDetails };

/** Reads and replaces the company on a trial desk, or on an organization the actor belongs to. */
async function change(who: Who, orgId: string, program: string, fn: (now: Current) => { name?: string; details: CompanyDetails }): Promise<void> {
  if (isTrial(who))
    return updateTrial<TrialHeader, void>(who, program, async (desk) => {
      const next = fn({ name: desk.company, details: desk.companyDetails });
      if (next.name) desk.company = next.name;
      desk.companyDetails = next.details;
    });
  if (who.role !== "client") throw new ForbiddenError("Only the organization's own people can change its details");
  await withTenant(principal(who), async (tx) => {
    const [org] = await tx.select().from(organizations).where(eq(organizations.id, orgId)).for("update");
    if (!org) throw new NotFoundError("Organization not found");
    const profile = org.profile as OrgProfile;
    const { details } = fn({ name: org.name, details: profile.aviation });
    await tx.update(organizations).set({ profile: { ...profile, aviation: details } }).where(eq(organizations.id, orgId));
  });
}

/** Names the company a trial is for. Details that came from public data follow the new name; details someone edited stay. */
export async function setTrialCompany(visitor: TrialVisitor, program: string, company: string | undefined): Promise<void> {
  const name = companyName(company);
  const found = await lookUpCompany(name);
  await change(visitor, "", program, ({ details }) => ({ name, details: details?.source === "user" ? details : found }));
}

/** Fills the details in again from public data, replacing what is there. Changes nothing but the outcome when there is no match. */
export async function refreshCompany(who: Who, orgId: string, program: string, name: string): Promise<void> {
  const found = await lookUpCompany(name);
  await change(who, orgId, program, ({ details }) => ({ details: found.lookup === "found" ? found : { ...details, lookup: found.lookup, similar: found.similar } }));
}

/** Fills the details in from the certificate the user picked out of the close names. */
export async function pickCompany(who: Who, orgId: string, program: string, certificate: string): Promise<void> {
  const list = await listAirOperators();
  if (!list) throw new ValidationError(["The FAA list cannot be read right now. Try again later, or enter the details yourself"]);
  const operator = list.operators.find((o) => o.certificate === certificate);
  if (!operator) throw new ValidationError(["That certificate is not on the FAA list"]);
  await change(who, orgId, program, () => ({ details: fromOperator(operator, list.asOf) }));
}

/** Saves what the user entered. */
export async function editCompany(who: Who, orgId: string, program: string, input: Partial<Record<CompanyField, string>>): Promise<void> {
  const entered: CompanyDetails = {};
  for (const f of companyFields) {
    const value = (input[f] ?? "").trim();
    if (value.length > COMPANY_FIELDS[f].max) throw new ValidationError([`${COMPANY_FIELDS[f].label} is too long`]);
    if (value) entered[f] = value;
  }
  await change(who, orgId, program, () => ({ details: { ...entered, source: "user" } }));
}

/** Gives an organization the details entered on a trial desk, if it is the same company and has none yet. */
export async function carryCompany(actor: Actor, orgId: string, desk: TrialHeader): Promise<void> {
  const { company, companyDetails } = desk;
  if (!company || !companyDetails) return;
  await change(actor, orgId, "", ({ name, details }) => ({ details: details ?? (name && sameCompany(name, company) ? companyDetails : {}) }));
}
