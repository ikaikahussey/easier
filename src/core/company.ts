/**
 * What a compliance desk knows about the company besides its name. Filled in from the FAA's public
 * operator list where the name matches, and always the user's to change.
 */
export interface CompanyDetails {
  /** The name on the FAA list the details came from. */
  listedName?: string;
  certificate?: string;
  parts?: string;
  office?: string;
  aircraft?: string;
  /** "user" once anyone has edited them; a later lookup by name then leaves them alone. */
  source?: "faa" | "user";
  /** Publication date of the FAA list they came from. */
  asOf?: string;
  /** How the last lookup ended. */
  lookup?: "found" | "similar" | "none" | "unavailable";
  /** Close names, when none matched exactly. */
  similar?: { name: string; certificate: string }[];
}

/** The editable fields, their labels, and the longest value each takes. */
export const COMPANY_FIELDS = {
  certificate: { label: "FAA certificate designator", max: 20 },
  parts: { label: "Certificated under 14 CFR part", max: 40 },
  office: { label: "FAA certificate-holding office", max: 40 },
  aircraft: { label: "Aircraft", max: 1000 },
} as const;
export type CompanyField = keyof typeof COMPANY_FIELDS;
export const companyFields = Object.keys(COMPANY_FIELDS) as CompanyField[];
