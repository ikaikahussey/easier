import type { DeskDefinition } from "../types";
import { COMMON_LIMITS, course, duty, ecfr, onDates, q, unchecked, yearly } from "./helpers";

const C2009 = ecfr(47, "64.2009");
const C2010 = ecfr(47, "64.2010");

/**
 * A small carrier's yearly FCC filings and its customer-information training.
 * 47 CFR 54.711, 64.2009 and 64.2010 were read in December 2026.
 */
export const telecomFilings: DeskDefinition = {
  slug: "telecom-filings",
  name: "Telecom Filings Desk",
  tagline: "Keep a small carrier's yearly FCC filings on time, with the officer who signs each, and train and test staff on customer information rules.",
  audience: "For small telecommunications and VoIP providers under 47 CFR parts 54 and 64",
  signedBy: "your own officer",
  pricing: {
    counted: "filing entities",
    tiers: [
      { upTo: 1, monthlyCents: 100_00 },
      { upTo: 3, monthlyCents: 250_00 },
    ],
    basis: "One flat price by the number of filing entities. No setup fee.",
  },
  duties: [
    duty({
      key: "cpni-certificate",
      name: "File the annual CPNI compliance certificate",
      cite: "47 CFR 64.2009(e)",
      url: C2009,
      schedule: yearly(3, 1),
      who: "An officer of the carrier, as its agent",
      attest: "I am an officer of the carrier. I signed the certificate stating that I have personal knowledge that our operating procedures are adequate to comply with the CPNI rules, and it was filed with the statement of how they comply, the actions against data brokers, and the summary of customer complaints.",
      note: "Filed on or before March 1 for the previous calendar year.",
    }),
    unchecked({ key: "form-499-a", name: "File the annual revenue worksheet (Form 499-A)", cite: "47 CFR 54.711", url: ecfr(47, "54.711"), schedule: yearly(4, 1), who: "An officer", note: "The duty to file was read. The April 1 date is from general knowledge of the form's instructions." }),
    unchecked({ key: "form-499-q", name: "File the quarterly revenue worksheet (Form 499-Q)", cite: "47 CFR 54.711", url: ecfr(47, "54.711"), schedule: onDates([2, 1], [5, 1], [8, 1], [11, 1]), who: "An officer", note: "The dates are from general knowledge of the form's instructions. Mark it not applicable if your contribution is small enough to be excused." }),
  ],
  courses: [
    course({
      key: "cpni",
      name: "Customer information (CPNI) rules",
      cite: "47 CFR 64.2009(b)",
      url: C2009,
      months: 12,
      basis: "default",
      who: "The supervisor responsible for the training",
      attest: "{name} was trained on when they are and are not authorized to use customer proprietary network information, and took this test.",
      note: "Carriers must train their personnel on when they may use CPNI and must have an express disciplinary process. The rule sets no interval; this desk asks yearly.",
      questions: [
        q("tc-1", "A customer calls and asks you to read out the numbers they called last month. When may you?", ["Only after the customer gives the password on the account", "Whenever they give their name and address", "Whenever they sound like the account holder", "Never, under any circumstances"], "Call detail may be disclosed over the telephone on a customer's call only if the customer first provides a password.", "47 CFR 64.2010(b)"),
        q("tc-2", "A caller wants call detail but does not know the password. What may you do?", ["Send it to the address of record, or call the telephone number of record", "Read it out if they know the last bill's amount", "Email it to any address they give", "Ask a coworker to read it out instead"], "Without the password, call detail goes only to the address of record or by calling the telephone number of record.", "47 CFR 64.2010(b)"),
        q("tc-3", "A customer asks for account information in the store. What must they show first?", ["A valid photo ID that matches the account", "A recent bill", "Their phone", "Nothing"], "In-store disclosure requires a valid photo ID matching the customer's account information.", "47 CFR 64.2010(d)"),
        q("tc-4", "How may a customer be authenticated for online access to their account?", ["With a password, not with readily available biographical or account information", "With their date of birth", "With their street address", "With the last four digits of their Social Security number alone"], "Online access requires authentication that does not rely on readily available biographical or account information.", "47 CFR 64.2010(c)"),
        q("tc-5", "A password or the address of record on an account is changed. What must the carrier do?", ["Notify the customer immediately, without revealing the new information", "Nothing", "Wait for the next bill", "Send the new password to the new address"], "Customers must be notified immediately of these changes, and the notice must not reveal the changed information.", "47 CFR 64.2010(f)"),
        q("tc-6", "You want to run an outbound sales campaign that asks customers for approval to use their information. What comes first?", ["Supervisory approval of the request", "Nothing. Sales staff may send it", "A notice in the newspaper", "Approval from the customer's employer"], "Sales personnel must obtain supervisory approval of any proposed outbound marketing request for customer approval.", "47 CFR 64.2009(d)"),
        q("tc-7", "What happens to staff who use customer information when they are not authorized to?", ["The carrier's express disciplinary process applies", "Nothing the first three times", "The customer is billed", "Only a warning is ever possible"], "Carriers must have an express disciplinary process in place for unauthorized use.", "47 CFR 64.2009(b)"),
        q("tc-8", "How long must the carrier keep its record of marketing campaigns that use customer information?", ["At least one year", "One week", "Until the campaign ends", "It need not keep one"], "Carriers must keep a record of campaigns that use CPNI, and of disclosures to third parties, for a minimum of one year.", "47 CFR 64.2009(c)"),
        q("tc-9", "Who signs the yearly compliance certificate filed with the FCC, and by when?", ["An officer of the carrier, on or before March 1", "Any employee, by December 31", "The carrier's largest customer, by June 30", "Nobody. It is unsigned"], "An officer signs it as the carrier's agent, and it is filed annually on or before March 1 for the previous calendar year.", "47 CFR 64.2009(e)"),
        q("tc-10", "The carrier's opt-out mechanism stops working properly for many customers. What does the rule require?", ["Written notice to the Commission within five business days", "Nothing if it is fixed within a year", "A notice only to the customers who complain", "A new opt-out form next year"], "Carriers must notify the Commission by letter within five business days when opt-out mechanisms fail in more than an isolated way.", "47 CFR 64.2009(f)"),
      ],
    }),
  ],
  doesNot: ["File with the FCC or its administrator. That takes your own accounts and your officer's signature.", "Work out your revenue figures or your contribution.", ...COMMON_LIMITS],
  reviewed: "47 CFR 54.711, 64.2009 and 64.2010 were read in December 2026. The Form 499 due dates and state utility commission filings were not. The test questions follow 64.2009 and 64.2010. No telecommunications lawyer has reviewed them.",
};
