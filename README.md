# easier.company

**Business chores made easier.** Firm-grade professional services at plain prices. AI prepares the work, a licensed professional reviews and signs it, and the client pays a published flat fee.

The first products are **Form 990 preparation** (Easier Tax) and **monthly nonprofit close** (Easier Books).

## Business model

- **Flat, published prices**, set at roughly one-third to one-half of what a traditional firm charges (`PRICING` in each product module).
- **Human sign-off on every deliverable.** Each product declares which credentials may approve it (`reviewerCredentials`). Approval is blocked while any must-fix finding remains.
- **The Labor Pledge.** For every engagement, the platform estimates how many hours a human professional would have spent on the work, task by task, from the actual workload (accounts classified, expense lines allocated, programs written up, officers listed, schedules prepared). easier.company values those hours at a living wage and voluntarily contributes 12.4%, the combined Social Security (OASDI) payroll tax rate, to worker retirement: `contribution = hours × living wage × 12.4%`. The living wage is $23.08/hour, the unweighted average of the 50 states and D.C. for one working adult in the MIT Living Wage Calculator (2025); override with `LIVING_WAGE_HOURLY_CENTS`. The contribution comes out of easier.company's fee, not on top of it. Every quote shows the hours, the task breakdown, and the amount. See `src/core/pledge.ts` and each product's `labor` function.
  - Benchmarks (`BENCHMARK`, `BOOKS_MONTHLY_BENCHMARK`) are placeholder estimates. Replace them with a documented market survey before publishing.
  - Set `PLEDGE_RECIPIENT` to the fund that receives contributions.

## Architecture

```
src/core/            product-agnostic platform
  product.ts         ProductDefinition contract every product implements
  fields.ts          declarative intake: one spec → validation, form UI, form-data parsing
  workflow.ts        shared lifecycle: awaiting_documents → in_review → approved → delivered
  rules.ts           findings engine (error blocks approval; warning/info inform the reviewer)
  draft.ts           build → check → render pipeline
  ai/                AiTask (prompt + schema + deterministic fallback), AiRunner (caching), Anthropic adapter
  ledger/            CSV + trial balance import, line catalogs, classification pipeline, shared ledger rules
  render.ts          worksheet section builders; one generic UI renders every product
  pledge.ts          Labor Pledge terms
  crypto.ts          per-tenant envelope encryption, signed sessions
  db/                Drizzle schema + client, tenant/system transaction scopes
  services/          organizations, engagements, auth (the only path from UI to data)
src/domains/nonprofit  990-keyed line catalog shared by Books and Form 990
src/programs/        ongoing compliance programs (not engagements)
  part-120/          FAA drug and alcohol testing program desk: types, rules, service
  part-135/          pilot checks, training and medical due dates: rules, service
  fuel-tanks/        self-check behind the /fuel-tanks demand test; no desk, not in the registry
  desks/             desks built from a definition: one engine, one set of pages, one module per desk
src/products/        form-990, books, and the registry (index.ts)
  form-990/parts/      core-form parts: heading, IV (checklist), V, VI, VII, XI–XII
  form-990/schedules/  one module per IRS schedule (A, B, C, D, E, F, G, I, J, L, M, N, R): intake, computation, rules, worksheet
  form-990/export.ts   the approved return as line-numbered JSON (with Form 8879-TE values)
src/app, src/ui      Next.js pages and generic components
drizzle/             SQL migrations, including 0001_tenant_isolation.sql (RLS)
```

**Adding a product** means writing a module that satisfies `ProductDefinition` (intake spec, documents, `build`, `rules`, `render`, `quote`, optional `deadline`) and listing it in `src/products/index.ts`. Intake forms, the review workspace, workflow, audit trail, encryption, and pricing display come from the platform.

**Form 990 core form.** Every line of Form 990 (heading items A–M, Parts I–XII) and Form 990-EZ (Parts I–VI) is either computed from the classified ledger or collected in the intake. Part IV (the checklist) is answered from the books, the schedule triggers, and a short set of direct questions; any schedule or part it requires that this service does not prepare (Schedule D Parts I–V, H, K, R Part VI) is a blocking finding. Part VII lists every officer, director, trustee, key employee, and highest compensated employee with position, hours, and the three compensation columns, plus the five highest contractors over $100,000; Schedule J is triggered from its lines 3–5. Part XI reconciles net assets to the balance sheet and blocks approval on an unexplained difference. Form selection applies the $75,000 first-year and $60,000 early-years tests from the year of formation.

**Form 990 schedules.** The Part IV checklist (`form-990/schedules.ts`) decides which schedules apply. Each schedule module (`form-990/schedules/`) declares the client questions it needs, computes its figures from the ledger and those answers, checks them, and renders worksheet sections. Highlights:

- Schedule A computes the five-year public support tests (Part II for 170(b)(1)(A)(vi), Part III for 509(a)(2)), including the 2% donor limit, the $5,000/1% payer limit, disqualified persons, the first-five-years rule, and the 10% facts-and-circumstances test.
- Schedule B applies the general rule or, for organizations that pass the 33⅓% test, the special rule (greater of $5,000 or 2% of line 1h).
- Schedule C computes the 501(h) nontaxable amounts and the four-year averaging ceilings.
- Schedule D Part VI is built from the fixed asset accounts and must tie to Part X line 10c; Parts VII–X list the accounts behind Part X lines 12, 13, 15, and 25; Parts XI–XII reconcile audited statements to Part I lines 12 and 18.
- Schedule G splits event receipts: the contribution portion moves from Part VIII line 8a to line 1c before anything else reads revenue.
- Schedules E, F, I, J, L, M, N, and R list and check the detail and tie it to the books where possible.

Schedule questions are optional in the intake form (folded by default) and become blocking findings when the schedule applies. Clients can revise their answers until the engagement goes to review. Not prepared: Schedule D Parts I–V (donor advised funds, easements, collections, escrow, endowments), Schedules H and K, Schedule A Part IV (supporting organizations), Schedule R Part VI, Forms 990-T and 4720.

**Export.** The approved return downloads from the package page as line-numbered JSON in whole dollars (`/engagements/{id}/package/return.json`): heading, Parts I–XII, every schedule's detail, Schedule O, the Form 990-EZ line mapping for EZ filers, and the Form 8879-TE Part I values. The same data downloads as a two-column keying sheet (`return.csv`: field, value) for entering the return into e-file software by hand or mapping it to a bulk-import template. Together they are the hand-off to filing software until a transmitter integration exists.

## Pilot operations

What the November 2026 pilot needs to run real engagements:

- **Engagement terms.** Each product lists the documents a client must accept before submitting (`consents`; text in `src/core/consents.ts`). Form 990 requires the engagement letter and the IRC 7216 consent to disclose return information to the platform and the AI provider. Each document is signed separately by typing a name and title. The form posts the version and SHA-256 hash of the text it displayed; the server refuses the acceptance if its current text differs, and records both in the audit trail. Changing the text or `PREPARER_OF_RECORD` invalidates earlier acceptances. Clients cannot accept terms until `PREPARER_OF_RECORD` names the actual preparer, and only the reviewer whose profile name and credential match it (e.g. "Jane Doe, EA") can sign. **The wording is a draft for counsel to review.**
- **Reviewer credentials.** Reviewers record their credential, number, issuer, PTIN, and EFIN at `/review/profile`. An admin checks them with the issuing body and verifies them at `/admin`; an admin cannot verify their own, and a credential edited after the admin loaded the page cannot be verified without reloading. Approval requires a verified credential that the product accepts (`reviewerCredentials`), and the approval event names the signer. Any change to a credential clears verification.
- **Reviewer time.** Claiming work in review starts a timer; approving or requesting changes stops it; reviewers can pause and resume, and add minutes for work outside the platform (for example, keying into Tax990). A running timer counts at most 4 hours per session, cannot run while the client has the work, and is stopped and credited when an admin reassigns the engagement. `/admin` shows mean and maximum reviewer hours per form type against the 6-hour gate for a full Form 990.
- **E-filing record.** Products with `filedWithIrs` continue past delivery: record the 20-character MeF submission ID (filed), then IRS acceptance or rejection with its date. A rejected return can be refiled or reopened.
- **Invoices.** Admins record the invoice amount, issue date, paid date, and reference per engagement at `/admin`. Engagements are not paid online; one-time offers are (see Online payments).
- **Labor Pledge accrual.** `/admin` totals the pledge on signed work until a recipient fund is chosen.

**Classification pipeline:** reviewer override → keyword rule → AI (validated against the account type) → catch-all line flagged for review. AI outputs are cached per draft by input hash, so reviewer edits do not trigger new model calls unless an AI input changed. Without `ANTHROPIC_API_KEY`, deterministic fallbacks run and unmatched accounts are routed to the reviewer.

## Part 120 Compliance Desk

An ongoing compliance program for employers with an FAA drug and alcohol testing program (14 CFR part 120, with procedures from 49 CFR part 40). It is off unless `P120_ENABLED=1`. When on, it is listed on the signed-in home page and each organization page links to `/p120/{orgId}`. Programs are registered in `src/programs/index.ts`, the counterpart of the product registry.

It is a program, not a product: there is no engagement, quote, draft, or reviewer. The employer's own designated employer representative (DER) enters facts and owns every decision. easier.company is a service agent, and 49 CFR 40.355 bars a service agent from acting as DER, so staff accounts have no access to these tables at all.

| View | What it does |
| --- | --- |
| Dashboard | Open items ranked critical first |
| Roster | Each person's file and the clearance gate; `roster.csv` for a scheduling system |
| Random | Quarterly draw from the people on duty, progress against the annual minimum |
| Events | Post-accident and reasonable-cause clocks; collection or a recorded reason |
| Records | Index of records with the earliest discard date and its basis |
| Contractors | Coverage for anyone doing safety-sensitive work by contract |
| Audit | Self-audit scored from the records, plus the activity log |
| Annual report | MIS draft counts; whether a report is required; DER records the filing |

**Rules** live in `src/programs/part-120/rules.ts` as pure functions with their citations, and no model call decides anything. Values checked in November 2026:

- Clearance: verified negative pre-employment drug result before first duty (120.109(a)); written consent, the two-year prior-employer request, and the direct question (49 CFR 40.25); records obtained or a good-faith effort documented within 30 days of first duty.
- Random: 25 percent drugs, 10 percent alcohol for 2025 and 2026. **Add each new year's rates to `RULES.randomRates` when the FAA publishes them**; until then the default applies and the audit says the rate is unconfirmed.
- Clocks: post-accident drug test within 32 hours; alcohol within 2 hours or record why, stop at 8 hours.
- Reports: Federal Air Surgeon and FAA within 2 working days (weekends skipped, federal holidays not).
- Retention: 5 years for violations, reports, and annual reports; 3 for prior-employer records; 2 for training and testing decisions; 1 for negatives. Pilots' negative results are held 5 years as a conservative reading of the pilot-records exception; confirm before relying on it.
- Annual report: Part 121, 50 or more covered employees on January 1, or FAA notice; due March 15.

**Data.** `p120_programs` holds settings. `p120_records` holds one row per person, test, draw, event, contractor, or filing, each sealed with the organization's key and bound to its kind and id. `p120_log` is append-only. Row-level security admits organization members only; the restricted role cannot delete records or change the log. The roster export states who is cleared and never why, because a reason can reveal a test result.

**Terms.** The employer accepts `src/programs/part-120/terms.ts` at enrollment; the program row stores the version, a hash of the text shown, the signer, and the time. If the text changes, the desk pauses for that employer (nothing is decrypted or recorded) until its representative accepts the new text. The text is a draft for counsel to review.

**Operator page.** `/part-120` is public when the flag is on: it opens a trial desk (see "Product addresses and trials"), says what the desk does and does not do, shows the price by headcount, and takes access requests, which join the waitlist as `aviation`.

**Not built:** document intake (custody forms, review officer letters), follow-up test schedules from a substance abuse professional's plan, accidents involving several employees in one entry, API tokens for scheduling systems, deletion of records past retention, and transfer of the DER role.

## Part 135 Currency Desk

An ongoing program for operators under 14 CFR part 135: a page for each pilot that walks through what is due, the written knowledge test, flight check forms, and due dates for checks, training and medicals. It is off unless `P135_ENABLED=1`. When on, it is listed on the signed-in home page and each organization page links to `/p135/{orgId}`. It began as the Onefile due-date tracker and was brought into Easier Compliance in December 2026.

Like Part 120 it is a program, not a product: no engagement, quote, draft, or reviewer. The operator's own people run it, an authorized check pilot certifies each test and check, and the operator's director of operations or chief pilot stays responsible for crew currency.

| Section | What it does |
| --- | --- |
| Summary | Counts of items overdue, in the grace month, due in 30 days, due in 31 to 90 days, and not recorded |
| Due next | Every item with a due date, earliest first, then every item with nothing recorded yet; `due-list.csv` for a spreadsheet or scheduling system |
| Pilots | One file per pilot; record a completion date, a due-date override, or not applicable |
| Waiting for you | Passed knowledge tests to certify, and training pilots have submitted for credit |
| Pilot page (`/pilots/{id}`) | The walkthrough, most urgent step first, with the form that finishes each step; printable test and check records; the pilot's private link |
| Knowledge test questions | The starter bank and the operator's own questions, by subject of 135.293(a) |
| Tracked items | The built-in items plus up to 20 of the operator's own, each with an interval in calendar months |

**Rules** live in `src/programs/part-135/rules.ts` as pure functions with their citations. The intervals were checked against the eCFR text in December 2026. **Neither they nor the starter test questions (`questions.ts`) have been reviewed by a check pilot or Part 135 practitioner.** Do that before an outside operator relies on them. `src/programs/regs.ts` turns each citation into a link.

- 135.293(a) knowledge test and 135.293(b) competency check: 12 calendar months. 135.297 instrument proficiency check: 6. 135.299 line check: 12. Recurrent training (135.351): 12. The 297 and 299 items apply to pilots in command.
- A due date is the last day of the month. Checks and training get one grace month (135.301(a), 135.323(b)).
- Completing an item in the month before or after its due month keeps the original due month (`keptDue`). A due-date override replaces the computed month.
- A medical certificate's expiry is worked out from class, examination date and age (61.23(d)), or entered.
- A check that was not passed shows as "Not passed" until it is passed (135.301(b)).

**Tests, checks and credit** (`src/programs/part-135/testing.ts`). 135.293(a) requires the FAA or an authorized check pilot to give the knowledge test, so the app builds, presents and scores the written part, and nothing is recorded as complete until a check pilot states how each subject was covered and certifies it. Subjects 1 to 3 cannot be covered by starter questions alone, because they include the operator's own manual, aircraft and loading. Flight checks are recorded on a form a check pilot completes. A pilot can submit outside training for credit; the employer decides, and only its own training or training from another part 135 carrier or a part 142 center under a contract or other arrangement (135.324) can be credited. Records are per operator: nothing carries from one employer to another.

**Pilot links.** `/pilot/{token}` opens one pilot's page with no account. The token is signed, lasts 90 days, and reads through row-level security as the member who created it, so it stops working if that member leaves, or when it is replaced or turned off.

**Data.** `p135_programs` holds the time zone. `p135_records` holds one row per pilot, operator-defined item, test, check, question or credit submission, sealed with the organization's key and bound to its kind and id. `p135_log` is append-only. Row-level security admits organization members only; staff have no policy. The restricted role cannot delete records, change the log, or change the program row, so pilots and items are archived instead of deleted.

**Not built:** terms of use specific to the desk, PRD reporting, uploaded training documents, one pilot profile across employers, reminders by email or text, import from a spreadsheet, and API access for scheduling systems.

## Desks built from a definition

Seventeen more compliance desks run on one engine. Each is a module in `src/programs/desks/definitions/` that lists the duties a rule puts on a business, when each falls due, who has to sign it and the statement they confirm, and the written tests its people take. `rules.ts` works out due dates and builds and scores tests; `service.ts` stores and guards the records; `src/ui/desk.tsx` and `src/ui/desk-taker.tsx` are the only pages. Adding a desk means writing a definition and listing it in `src/programs/desks/index.ts`; `definitionProblems` and `tests/desks.test.ts` check it.

**Every desk is off unless `DESKS_ENABLED` names its slug** (comma-separated, or `all`). Off, its pages answer "not found" and it is absent from the home page, the organization page, the funnel and the launch checks. Merging this code publishes nothing.

| Address | Desk | For | Written tests |
| --- | --- | --- | --- |
| `/security-program` | Security Program Desk | Tax preparers and other small financial institutions, 16 CFR part 314 | Security awareness |
| `/driver-files` | Driver File Desk | Motor carriers, 49 CFR parts 382 and 391 | |
| `/tank-inspections` | Fuel Tank Desk | Underground tank owners, 40 CFR part 280 | Class C operator |
| `/injury-log` | Injury Log Desk | Employers who keep the OSHA 300 log, 29 CFR part 1904 | |
| `/condo-association` | Condo Association Desk | Hawaii condominium associations, HRS chapter 514B | |
| `/defense-self-assessment` | Defense Supplier Desk | CMMC Level 1 contractors, 32 CFR part 170 | |
| `/food-safety-plan` | Food Safety Plan Desk | Food facilities, 21 CFR part 117 | Food hygiene and food safety |
| `/charity-registrations` | Charity Registration Desk | Nonprofits registered to solicit in one state or many | |
| `/adviser-compliance` | Adviser Compliance Desk | Registered investment advisers, 17 CFR part 275 | |
| `/telecom-filings` | Telecom Filings Desk | Small carriers and VoIP providers, 47 CFR parts 54 and 64 | Customer information (CPNI) rules |
| `/office-safety` | Dental and Medical Office Desk | Offices under 29 CFR 1910.1030 and 45 CFR part 164 | Bloodborne pathogens; patient privacy and security |
| `/certified-payroll` | Certified Payroll Desk | Davis-Bacon contractors, 29 CFR part 5 | |
| `/rental-tax` | Vacation Rental Tax Desk | Hawaii transient accommodations, HRS chapter 237D | |
| `/unclaimed-property` | Unclaimed Property Desk | Holders reporting to one state or many | |
| `/single-audit` | Federal Award Audit Desk | Organizations spending federal awards, 2 CFR part 200 subpart F | |
| `/water-system` | Small Water System Desk | Community water systems, 40 CFR part 141 subpart O | |
| `/crew-testing` | Crew Testing Desk | Marine employers, 46 CFR part 16 | |

`/fuel-tanks` is still the demand test for a managed service that does not exist. When `tank-inspections` is switched on, the page also points to the Fuel Tank Desk.

**What a desk is.** A record and a calendar. The client's own responsible person records that each item was done, when, and who signed; where the rule names a signer, the form shows the statement they confirm and refuses without it. A desk holds no documents and decides nothing. It asks for no Social Security numbers, license numbers, medical details or test results, and refuses text shaped like a Social Security number.

**Schedules** (`Schedule` in `types.ts`): counted from the last completion; a fixed date each year or every second year; several fixed dates a year; a day each month; a time after the fiscal year ends; a date someone else sets, which the user enters and which then repeats; or once. A completion of a duty with deadlines either satisfies the open deadline or is kept as history only: it counts when its date is on or after the day that deadline opens (`opensOn` in `rules.ts`: a report cannot be made before its period ends, so a monthly return opens on the 1st of its deadline's month, a deadline counted from the fiscal year end opens the day after that year ends, and a fixed yearly date opens on January 1 of its year or six months before it, whichever is later). The person recording it can say otherwise in "Counts for", and the desk says so when a completion was kept as history only. A license or credential expiry (`renews`) asks for the new date. So last year's late filing, or the same filing entered twice, cannot make a deadline disappear. A deadline that passed before the desk was opened is named on the duty until something is recorded for it. A repeating entered date keeps its day of the month, and a renewal can carry the new date it was given. Where the rule says only "periodically", the desk asks at its own interval and says so (`basis: "default"`).

**What was checked.** Every duty and course carries `checked`: true only when its cited text was read while the definition was written, in December 2026, and the desk and its public page print "Rule read December 2026" or "Not checked at its source" beside each one. Each definition's `reviewed` says the same in a sentence. State rules were mostly not read. **No practitioner or lawyer has reviewed any definition or test question.** Do that before an outside customer relies on one.

**Prices** in the definitions are placeholders carried over from the December 2026 ranking: they were never compared with competitors for six of the desks and have not been approved. Each desk is in beta, so nothing is billed.

**Written tests and the test-taker's page** (`/t/{token}`). A course has starter questions and the organization's own. A test draws from both, prefers questions the person has not been asked, and shuffles each one's choices. The person takes it from a private link with no account, or on the organization's own device; either way the same function, `takerView`, decides what the page is given:

- The person's own name, their employer's name, and their own tests and training. No other person, no unit, no duty, no signer, no note, and not the organization's question list.
- A waiting test carries its questions without the answer key or the explanations. They are not in the page, so they cannot be read from its source. The answers to missed questions appear only after the one submission: on the private link, and on the result page a test taken on the organization's own device ends on. The desk links to that result for whoever certifies it.
- The score is worked out on the server. A test is submitted once, every question must be answered, and the person confirms that they are the one named and answered alone.
- A passed test counts only when the person the rule names certifies it with their name, title and the course's statement. Nobody certifies their own.
- The link is signed under a key used for nothing else, names one person, stops after 30 days, is replaced or turned off at will, ends when the person is archived, and reads through row-level security as the member who made it, so it stops if that member leaves. A wrong link is simply not found. Opens and submissions are limited per network address.
- The page is not indexed and not cached, links to no other site, loads nothing from one, and under the site's `same-origin` referrer policy its address is never sent to one.

The Part 135 pilot link now strips the answer key and explanations from a test in the same way until a check pilot certifies it.

**Data.** `desk_programs` has one row per organization and desk. `desk_records` holds one sealed row per subject (the organization itself, a unit, a person), test, question or own deadline, bound to its desk, kind and id. `desk_log` is append-only. Row-level security admits organization members only; staff have no policy. The restricted role cannot delete records, change the log, or change a program row. The CSV export carries names, items, dates and statuses, never signers or notes, and writes cells that begin like a formula as text.

**Not built:** uploads, reminders by email or text, import from a spreadsheet, terms of use specific to a desk, a timer on tests, proof of who sat a test beyond their own statement and the certifier's, deletion past retention, and any filing with an agency.

## Funnel: visit to purchase

`/admin` shows, for the last 7, 30, or 90 days, how many people reached each step of each product, from the first visit to a paid invoice (`src/core/services/funnel.ts`).

| Steps | Where the number comes from |
|---|---|
| Page visit, save step reached | `CountView` posts the step's name to `/count` from the browser, so crawlers and prefetches are not counted |
| Trial desk opened, trial balance previewed | Counted in the server action that does it |
| Account, organization, desk saved, order started, submitted, signed, invoiced, paid | The records themselves, so past activity is included |

- The first two rows are daily totals in `funnel_counts`: a day, a product, a step, and a number. A visitor counts once per network address per day, using the same one-day address hash as the throttles. No cookie, no third party, and nothing the visitor enters.
- Staff and preview deployments are not counted. Client accounts made for testing are.
- Compliance desks end at "saved": they have a published price but are not billed during the beta, so there is no purchase to count.
- Compliance desk prices are set per program in `src/programs/index.ts`; `src/programs/pricing.ts` records what they were compared with and the wording shown during the beta.
- The privacy policy describes this. Counting anything more means changing that text first.

## Online payments

One-time work at a flat price is ordered and paid for at `/pay/{offer}` (`src/core/offers.ts`). The first offer is the Part 135 pilot records review at `/pay/part-135-review`: $299, one time, for up to 10 pilots. The page is not linked from the site and is not indexed; it is the link to send an operator who has said yes.

Payment goes through **Easier Pay**, the payments product of the Easier Stack service (the `mezz` repository), which opens a Stripe-hosted payment page. This site holds no Stripe key and never sees a card.

| Screen | What it does |
|---|---|
| `/pay/{offer}` | The offer, its price, and the order form: company, name, work email, headcount. Submitting it opens the payment page |
| Payment page | Stripe's, opened by Easier Pay. It returns the buyer to the order's page whether they pay or go back |
| `/pay/order/{token}` | Paid: the receipt and what to send next. Returned but not yet confirmed: a short wait that reloads itself for a minute. Not paid: the order and a button that opens a new payment page |
| `/admin`, Online payments | Every order, paid or not, with the buyer's contact |

- **Turning it on.** Set `EASIER_URL`, `EASIER_TOKEN` and `EASIER_WEBHOOK_SECRET`, which Easier Pay writes to the host when the project is synced, and set the project's webhook URL in Easier Pay to this site's `/api/easier`. With any of the three missing, `/pay` answers Not found and `/admin` reports Online payments as an open item. Set them for the production environment only: previews share the production database.
- **How an order becomes paid** (`src/core/services/orders.ts`). Either Easier Pay forwards Stripe's signed event to `/api/easier`, or the order's page asks Easier Pay for the status when the buyer returns, whichever comes first. Both check the amount against the order. The event's signature is verified with `EASIER_WEBHOOK_SECRET`, and events older than five minutes are refused. A repeated event changes nothing.
- **What is stored.** `orders`: the offer, amount, company, contact name, email, headcount, status, and the payment page's ID. The order's page is found by the hash of the token in its address. The table has no grant to the restricted role. An unpaid order is removed 30 days after it was started.
- **The redirect.** The Content-Security-Policy's `form-action` names `https://checkout.stripe.com`, because browsers apply it to the redirect that follows a form post. A Stripe account with its own checkout domain needs that domain added in `next.config.ts`.
- **Adding an offer** means adding an entry to `OFFERS`. Its page, order form, payment, receipt and admin row follow.

**Not built:** refunds (made in Stripe; an order stays paid here), an email to the buyer or to us when an order is paid, sales tax, subscriptions for the compliance desks (Easier Pay supports them; the desks are not billed during the beta), and payment for engagements.

## Product addresses and trials

Each product's public address is its slug, linked from the home page in both access modes.

| Address | Without an account |
| --- | --- |
| `/part-120` | Opens a working desk at `/part-120/desk` |
| `/part-135` | Opens a working desk at `/part-135/desk` |
| A desk's slug, such as `/office-safety` | Opens a working desk at `/office-safety/desk`, when `DESKS_ENABLED` names it |
| `/form-990` | Upload a trial balance: which form applies, the figures by line, the checks |
| `/books` | Upload a trial balance: the statements and the checks |

**Demand test.** `/fuel-tanks` offers owners of underground fuel tanks a ten-question self-check (`src/programs/fuel-tanks/self-check.ts`) and a request form. The service it describes does not exist, and the page says so. Answers are scored on the server and not stored. Requests join the waitlist as `fuel_tanks` and are listed at `/admin` with the page's visit, self-check, and request counts. The page is not linked from the home page. The questions were checked against published text of 40 CFR part 280 in December 2026; no tank compliance practitioner has reviewed them.

**Trial desks** run the same service functions and rules as an organization's desk. `run` in each program's `service.ts` takes either a signed-in actor (tenant transaction, organization key) or a trial visitor (`src/core/services/trials.ts`). An account is needed only at `/part-120/save` or `/part-135/save`, which creates or picks the organization, enrolls it, and moves the records across.

- One row per trial in `trial_desks`, sealed under the master key, found by the hash of a token in an httpOnly cookie. System access only. It stops opening after 14 days; expired rows are deleted when the next trial opens. At most 256 KB each, and 20 opened per network address per hour.
- Opening a desk asks for the company. It heads the desk, can be changed there, and is filled in as the organization on the save page (or selects the organization that already has that name).
- Company details (certificate designator, parts, FAA office, aircraft) are filled in from the FAA's weekly list of Part 135 operators when the name matches exactly one certificate, ignoring case, punctuation and legal suffixes. Close names are offered as choices. The user can edit everything, and edited details are never replaced unless they ask. The whole list is fetched (`src/core/connectors/air-operators.ts`) and kept in memory for a day, so no company name leaves the server. Saved desks keep the details in the organization's profile. The list does not cover operators certificated only under Part 121, or Part 145 repair stations.
- A trial cannot enroll, export, or record the annual report filing.
- Part 120 practice draws, and the tests they selected, are not saved. A trial can be reopened at will, so carrying a draw over would let someone repeat it until they liked the names.
- By invitation, a visitor without access can use a trial but not save it; the save page says so and links to the access request.

**Previews** (`src/products/preview.ts`) store nothing and call no model. Prices appear only when `SITE_ACCESS=open`.

## Priorities

`node scripts/priorities.mjs` ranks the open work. It applies the order risk, then revenue, then moat, with risk treated as a gate on each service line (ranked by the value of what it unblocks), moat as a multiplier on revenue, and deadlines with lead time pulled forward. The line and item estimates at the top of the script are entered by hand; edit them and rerun.

## Client data protection

Isolation is enforced in independent layers:

1. **Postgres row-level security.** Client-data queries run as the non-owner `easier_app` role, with the user set per transaction. Tenancy derives from the `memberships` table, never from a request parameter. A query with no `WHERE` clause still returns only the caller's rows. Staff identity is honored only if the `users` table confirms the role.
2. **Composite foreign keys** force every document, draft, and event to carry the same `org_id` as its engagement.
3. **Per-client encryption.** Each organization has its own AES-256 data key, wrapped by `DATA_ENCRYPTION_KEY`. Intake, uploaded files, parsed data, drafts, overrides, and audit payloads are sealed with AES-256-GCM and bound to org and record IDs. Ciphertext moved to another tenant or record will not decrypt. Destroying an org's key (`destroyOrganizationKey`) makes its data unrecoverable.
4. **Assignment-gated staff access.** Reviewers see queue metadata. They can read content, and the org key, only for engagements assigned to them. Every staff view is written to the client-visible audit trail.
5. **Application controls.** Accounts are created at `/signup` with email (the username) and password; a confirmation link is emailed and the account shows a banner until it is followed. Sign-in is email and password (scrypt hashes, readable only by system code, lockout after 8 failures in 15 minutes). The emailed single-use, hashed, 15-minute link (consumed by POST so link scanners cannot burn it, rate limited) remains the fallback and the password-reset path: a session that began with a link may set a new password without the old one. Sessions are HMAC-signed, httpOnly cookies. Responses carry a strict CSP, `frame-ancestors 'none'`, HSTS, and `no-store` on client pages. Uploads are capped at 5 MB.
6. **AI boundary.** A model call receives only the current engagement's data. Cached AI outputs live inside that engagement's encrypted draft.

## Access and launch

**Invitation only (default).** The public sees a teaser at `/` with a waitlist form, the product pages with their trials and previews, and the terms and privacy policy. Saving and everything else requires sign-in, and sign-in is limited to staff (`ADMIN_EMAILS`, `REVIEWER_EMAILS`), emails in `ACCESS_EMAILS` (comma-separated), and existing users. Anyone else who requests a sign-in link or signs up is added to the waitlist and gets the same on-screen message, so the form does not reveal who has access. Waitlist rows live in the `waitlist` table, readable only by server code.

**Open to the public (`SITE_ACCESS=open`).** Anyone can create an account. `/` becomes the public page: each line with its price and whether it is taking customers, the Labor Pledge, and a create-account button. `/labor-pledge` is public.

What opening does not relax:

- **A line only takes customers it can serve.** A product with engagement terms is closed until `PREPARER_OF_RECORD` names the licensed signer: the public page says "opening soon", the organization page offers no start link, and `createEngagement` refuses. A program follows its own switch (`P120_ENABLED`). See `src/core/launch.ts` and `src/launch.ts`.
- **Nothing is stored for an unconfirmed address.** An account cannot add an organization until it has followed the emailed link, so open sign-up cannot be used to store data or spend on AI anonymously. Trial desks are the one exception, with the limits above.
- **Terms of service and privacy policy.** `/terms` and `/privacy` render `src/core/site-terms.ts`. Sign-up records the version and a SHA-256 hash of the text shown; the server refuses an acceptance whose hash differs from the current text. An account created by an emailed link, or one whose acceptance predates a change, accepts on its organizations page before it can add an organization. `CONTACT_EMAIL` is part of the text, so changing it asks for acceptance again. **Both documents are drafts for counsel**; governing law, dispute resolution, and the operator's legal name are not yet written.
- **Throttles.** Sign-up, password sign-in, sign-in links, and waitlist forms are limited per network address (`throttle_events`, keyed by a hash of the address, kept one day), in addition to the per-email limits.

**Preflight.** `npm run preflight` prints the launch checks. The Vercel build runs it first, and a production build with `SITE_ACCESS=open` fails while any blocking check fails, so the previous deployment stays live instead of the site opening half-configured. Blocking: database, encryption key, session secret, email delivery (`RESEND_API_KEY` set and `MAIL_TRANSPORT` not `log`), an https public address, `CONTACT_EMAIL`, an admin, and at least one open line. Reported but not blocking: preparer of record, counsel review of the legal text, pledge recipient, AI key. `/admin` shows the same list, including which documents are still marked draft.

To open: fix every blocking item at `/admin`, set `SITE_ACCESS=open` in the production environment, and redeploy.

## Themes

All UI colors come from `src/ui/theme.ts`. Set `SITE_THEME` to `poster` (default: blue, red, gold), `teal`, or `arcade`. To add a theme, add an entry to `THEMES` with the same 15 tokens; `tests/theme.test.ts` fails the build if it misses WCAG contrast minimums.

## Running locally

```bash
npm install
npm run dev        # embedded Postgres in ./.pglite; sign-in links print to the server log
```

Set `REVIEWER_EMAILS=you@example.com` to sign in as a reviewer.

## Tests

```bash
npm run check      # typecheck → unit/integration tests → production build → end-to-end
```

- `tests/core.test.ts`, `tests/products.test.ts`: parsing, classification, deadlines, rules, form selection, schedules, allocation, pledge.
- `tests/schedules.test.ts`: each schedule's computation against figures worked by hand from the fixtures.
- `tests/core-form.test.ts`: form selection by age, Part IV answers, Part VII, Part XI reconciliation, Parts V–VI, Schedules E, N, C averaging, R Part V, D Parts VII–X, and the export.
- `tests/services.test.ts`: full lifecycle plus tenant isolation against real Postgres (PGlite) with RLS, and pilot operations (consents, credentials, review time, e-filing record, invoices, metrics).
- `tests/part120.test.ts`: Part 120 rules: clearance gate, draw planning, event clocks, reports, retention, annual report, self-audit.
- `tests/part120-services.test.ts`: Part 120 lifecycle against real Postgres (PGlite) with RLS, including denial to other tenants and to staff.
- `tests/part135.test.ts`, `tests/part135-services.test.ts`: Part 135 due dates, grace months, the board and the export; the desk's lifecycle against real Postgres (PGlite) with RLS, including denial to other tenants and to staff.
- `tests/part135-testing.test.ts`: citation links, building and scoring tests, certification, flight checks, kept due months, medical expiry, the walkthrough, pilot links, and credit for outside training.
- `tests/desks.test.ts`: every definition is sound and says what was checked; due dates for each kind of schedule; the board and the export; building and scoring tests; what a test-taker's page is given.
- `tests/desks-services.test.ts`: a desk's lifecycle against real Postgres (PGlite) with RLS: signed completions, own deadlines, written tests, certification, the test-taker's link and every way it stops, trial desks, and denial to other tenants and to staff.
- `tests/funnel.test.ts`: visitor counts, what they store, and the funnel from visit to paid invoice.
- `tests/trials.test.ts`: trial storage and limits, saving a trial to an organization, and the trial balance previews.
- `tests/launch.test.ts`: launch checks, line availability, and the site terms hash.
- `tests/pay.test.ts`, `tests/orders.test.ts`: the Easier Pay client and event signatures; orders from the form to paid by event or by status check, repeats, wrong amounts, unpaid orders removed, and denial to the restricted role and to non-admins.
- `scripts/e2e.mjs`: drives the production build through plain HTML forms (no JavaScript) for sign-in, intake, upload, engagement terms, AI draft, reviewer claim, reclassify, credential verification, approve, e-filing record, keying sheet, and invoice, plus cross-tenant 404s. A second phase restarts the server with `SITE_ACCESS=open` and no preparer: the public page, sign-up through email confirmation and terms, closed lines, the readiness panel, and the sign-up throttle. Both phases run against a stand-in for Easier Pay: ordering the records review, leaving and resuming payment, a paid event, a payment found by status check, a forged event, and the admin list; in the second phase Easier Pay is disconnected and `/pay` answers Not found. It also runs two definition-driven desks: a signed completion, a written test taken by private link and certified, the export, a trial desk saved to an organization, and the 404 for a desk that is not switched on.

## Deploying (Vercel + Neon)

Set the variables in `.env.example`. `DATABASE_URL`, `DATA_ENCRYPTION_KEY` (`openssl rand -base64 32`), `SESSION_SECRET`, and `RESEND_API_KEY` are required in production. The `vercel-build` script runs the launch preflight and migrations before `next build`. The migration role must be able to `CREATE ROLE` (Neon's default owner can).

Previews share the production database, and every build runs the migrations. Name a branch `migration/...` when it adds one: `vercel.json` skips its preview, so the migration first runs when the branch is merged.

## Not yet built

- IRS e-file transmission (MeF) and Form 8879-TE e-signature. Approved work produces a review package today. No vendor yet offers a verified API for full 990/990-EZ data; see the e-file options note in the project.
- Payment for engagements (one-time offers are paid online; see Online payments), multistate charity registration, document (PDF) intake, and automated credential lookups (credentials are verified by an admin).
- A column mapping from the keying sheet to Tax990's bulk-import templates; it needs the template files from a Tax990 professional account.
