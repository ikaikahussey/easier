import type { DeskDefinition } from "../types";
import { byDefault, COMMON_LIMITS, course, duty, ecfr, every, once, q, unchecked, yearly } from "./helpers";

const URL = ecfr(16, "314.4");
const SMALL = "Firms holding information on fewer than 5,000 consumers are excused from this (16 CFR 314.6). Mark it not applicable if that is you.";

/**
 * The FTC Safeguards Rule for tax preparers and other small financial institutions.
 * 16 CFR 314.4 and 314.6 were read in December 2026, with the IRS Form W-12 instructions.
 */
export const safeguards: DeskDefinition = {
  slug: "security-program",
  name: "Security Program Desk",
  tagline: "Keep the written security program the FTC Safeguards Rule requires: the named person, the yearly report, the tests, and staff training with a written test.",
  audience: "For tax preparers and other small financial institutions under 16 CFR part 314",
  signedBy: "your own Qualified Individual",
  pricing: {
    counted: "people with access to client data",
    tiers: [
      { upTo: 3, monthlyCents: 39_00 },
      { upTo: 15, monthlyCents: 149_00 },
    ],
    basis: "One flat price per firm. No setup fee.",
  },
  duties: [
    duty({
      key: "qualified-individual",
      name: "Name the Qualified Individual who oversees the security program",
      cite: "16 CFR 314.4(a)",
      url: URL,
      schedule: once,
      who: "The firm's owner or a senior officer",
      attest: "This person is designated to oversee and implement our information security program. If they work for a service provider, we keep responsibility and a senior member of our staff oversees them.",
    }),
    byDefault({
      key: "risk-assessment",
      name: "Repeat the risk assessment",
      cite: "16 CFR 314.4(b)",
      url: URL,
      schedule: every(12),
      who: "The Qualified Individual",
      note: "The rule says to reassess periodically. Firms with fewer than 5,000 consumers need not put it in writing (16 CFR 314.6).",
    }),
    byDefault({ key: "access-review", name: "Review who has access to customer information", cite: "16 CFR 314.4(c)(1)", url: URL, schedule: every(12), who: "The Qualified Individual", note: "The rule says to review access controls periodically." }),
    duty({ key: "penetration-test", name: "Penetration test", cite: "16 CFR 314.4(d)(2)", url: URL, schedule: every(12), who: "A tester the Qualified Individual arranges", note: `Required yearly unless you monitor continuously. ${SMALL}` }),
    duty({ key: "vulnerability-scan", name: "Vulnerability assessment", cite: "16 CFR 314.4(d)(2)", url: URL, schedule: every(6), who: "A tester the Qualified Individual arranges", note: `Required at least every six months unless you monitor continuously. ${SMALL}` }),
    byDefault({ key: "service-providers", name: "Assess your service providers", cite: "16 CFR 314.4(f)", url: URL, schedule: every(12), who: "The Qualified Individual", note: "The rule says to assess them periodically, and to require safeguards by contract." }),
    byDefault({ key: "incident-plan", name: "Review the written incident response plan", cite: "16 CFR 314.4(h)", url: URL, schedule: every(12), who: "The Qualified Individual", note: SMALL }),
    duty({
      key: "annual-report",
      name: "Qualified Individual's written report to the board or a senior officer",
      cite: "16 CFR 314.4(i)",
      url: URL,
      schedule: every(12),
      who: "The Qualified Individual",
      attest: "I am the firm's Qualified Individual, and I gave this written report on the security program to the board or, with no board, to a senior officer.",
      note: SMALL,
    }),
    byDefault({ key: "security-plan", name: "Review and update the written data security plan", cite: "IRS Form W-12 instructions, line 11", schedule: every(12), who: "The firm's owner", note: "Paid preparers confirm on the PTIN application that they keep a written plan." }),
    unchecked({ key: "ptin", name: "Renew each preparer's PTIN", cite: "IRS Form W-12 instructions", schedule: yearly(12, 31), who: "Each preparer", note: "The yearly renewal was read in the instructions. The December 31 date is from general knowledge." }),
  ],
  courses: [
    course({
      key: "security-awareness",
      name: "Security awareness",
      cite: "16 CFR 314.4(e)(1)",
      url: URL,
      months: 12,
      basis: "default",
      who: "The Qualified Individual",
      attest: "{name} completed our security awareness training, which covers the risks our risk assessment found, and took this test.",
      note: "The rule requires security awareness training kept up to date with your risk assessment. It sets no interval; this desk asks yearly.",
      questions: [
        q("sp-1", "Who does the rule make responsible for overseeing the firm's information security program?", ["The Qualified Individual the firm designates", "Each employee, for their own computer", "The software vendor", "The IRS"], "The firm must designate a qualified individual to oversee and implement the program.", "16 CFR 314.4(a)"),
        q("sp-2", "Who must use multi-factor authentication?", ["Anyone accessing any of the firm's information systems", "Only people working from home", "Only the owner", "Only clients"], "The rule requires it for any individual accessing any information system, unless the Qualified Individual approves an equivalent control in writing.", "16 CFR 314.4(c)(5)"),
        q("sp-3", "When must customer information be encrypted?", ["When it is sent over outside networks and when it is stored", "Only when it is emailed", "Only on laptops", "Only during tax season"], "All customer information held or transmitted must be protected by encryption, in transit over external networks and at rest.", "16 CFR 314.4(c)(3)"),
        q("sp-4", "By when must customer information generally be securely disposed of?", ["No later than two years after it was last used to serve the customer, unless it must be kept", "Whenever the hard drive is full", "After ten years in every case", "Never"], "Disposal is due no later than two years after the last use for the customer, unless the information is needed for business, the law requires keeping it, or targeted disposal is not feasible.", "16 CFR 314.4(c)(6)"),
        q("sp-5", "A security event exposes the unencrypted information of 600 clients. What does the rule require of the firm?", ["Notify the FTC as soon as possible, no later than 30 days after discovery", "Nothing unless a client complains", "Notify the FTC within one year", "Only reset passwords"], "A notification event involving at least 500 consumers must be reported to the FTC no later than 30 days after discovery.", "16 CFR 314.4(j)"),
        q("sp-6", "You open an attachment and your computer starts behaving strangely. What do you do first?", ["Report it at once to the person our incident response plan names", "Keep working and mention it at the next staff meeting", "Delete the email and tell no one", "Try several fixes found online"], "The written incident response plan exists so that a security event is responded to promptly. It can only work if events are reported at once."),
        q("sp-7", "The firm hires an outside company that will handle customer information. What does the rule require?", ["A contract that requires the company to keep appropriate safeguards", "Nothing, because the company is responsible for itself", "Only a verbal promise", "That the company be located in the same state"], "Service providers must be required by contract to implement and maintain safeguards, and assessed periodically.", "16 CFR 314.4(f)"),
        q("sp-8", "Is your activity on the firm's systems monitored?", ["Yes. The rule requires the firm to monitor and log the activity of authorized users", "No. Monitoring employees is prohibited", "Only if you are suspected of something", "Only outside business hours"], "The firm must have controls that monitor and log authorized users' activity and detect unauthorized access or tampering.", "16 CFR 314.4(c)(8)"),
        q("sp-9", "The firm's Qualified Individual works for an outside IT company. Who stays responsible for compliance?", ["The firm", "The IT company", "Nobody", "The FTC"], "A firm that uses a service provider as its Qualified Individual keeps responsibility for compliance and must name a senior person of its own to oversee them.", "16 CFR 314.4(a)"),
        q("sp-10", "Without continuous monitoring, how often must the firm's systems be scanned for vulnerabilities?", ["At least every six months", "Every five years", "Only after a breach", "Never"], "Absent effective continuous monitoring, the rule requires annual penetration testing and vulnerability assessments at least every six months.", "16 CFR 314.4(d)(2)"),
      ],
    }),
  ],
  doesNot: ["Act as your Qualified Individual. The rule lets an outside provider fill that role only if you keep responsibility and name a senior person to oversee them (16 CFR 314.4(a)).", "Run a penetration test or a vulnerability scan. It records that one was done, by whom and when.", ...COMMON_LIMITS],
  reviewed: "16 CFR 314.4 and 314.6 and the IRS Form W-12 instructions were read in December 2026. The test questions follow that text, except the question on reporting a suspected event, which is general practice. No security practitioner or lawyer has reviewed them.",
};
