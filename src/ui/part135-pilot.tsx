import Link from "next/link";
import type { ReactNode } from "react";
import { AIRCRAFT, itemDefs, itemsFor, SEATS, type IsoDate, type Pilot, type State, type WithId } from "@/programs/part-135/rules";
import {
  COVERAGE,
  CREDIT_STATUS,
  creditBasis,
  coverageChoices,
  maneuversFor,
  MARK,
  missed,
  PROVIDER,
  nextText,
  SUBJECTS,
  subjectsFor,
  TEST_LIMITS,
  TEST_STATUS,
  walkthrough,
  type Check,
  type Credit,
  type FlightItem,
  type Mark,
  type Step,
  type Subject,
  type Test,
} from "@/programs/part-135/testing";
import { Button, buttonClass, Card, inputClass, Notice, PageTitle } from "./components";
import { Cite, Cited, Label, Opens, Pill, Tag } from "./part135-parts";

export type PilotQuery = { error?: string; test?: string; record?: string };

interface Props {
  viewer: "operator" | "pilot";
  state: State;
  pilot: WithId<Pilot>;
  today: IsoDate;
  orgName: string;
  /** This page's own address. */
  here: string;
  /** The desk, for the operator. */
  desk?: string;
  /** Every form on the page posts here. */
  action: (fd: FormData) => Promise<void>;
  /** Fields that say which desk or link a form belongs to. */
  hidden: Record<string, string>;
  query: PilotQuery;
  /** The pilot's private link. Null on a trial desk, which cannot have one. */
  link?: string | null;
}

const CHECK_NAME: Record<FlightItem, string> = { "293b": "Competency check", "297": "Instrument proficiency check", "299": "Line check" };
const CHECK_CITE: Record<FlightItem, string> = { "293b": "§135.293(b)", "297": "§135.297", "299": "§135.299" };
const Tick = ({ name, required, children }: { name: string; required?: boolean; children: ReactNode }) => (
  <label className="flex items-start gap-2 text-sm">
    <input type="checkbox" name={name} required={required} className="mt-1" /> <span>{children}</span>
  </label>
);

/** One pilot's page: what to do next, step by step, and the record of what is done. The pilot and the operator see the same steps. */
export function PilotPage({ viewer, state, pilot: p, today, orgName, here, desk, action, hidden, query, link }: Props) {
  const operator = viewer === "operator";
  const tests = state.tests.filter((t) => t.pilot === p.id);
  const checks = state.checks.filter((c) => c.pilot === p.id);

  const Op = ({ op, id, className, children }: { op: string; id?: string; className?: string; children: ReactNode }) => (
    <form action={action} className={className ?? "space-y-4"}>
      {Object.entries({ ...hidden, op, pilot: p.id, at: "pilot", ...(id && { id }) }).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      {children}
    </form>
  );

  const back = (
    <p className="no-print mb-4 text-sm">
      <Link href={here}>Back to {operator ? `${p.name}'s page` : "your page"}</Link>
    </p>
  );

  const taking = tests.find((t) => t.id === query.test && t.status === "assigned");
  if (taking)
    return (
      <>
        <Notice error={query.error} />
        {back}
        <PageTitle kicker={`${orgName} · ${p.name}`}>Knowledge test</PageTitle>
        <p className="mb-6 max-w-[72ch] text-sm">
          {taking.questions.length} questions. You need {taking.passMark}% to pass the written part. You can submit once, and answers are not saved until you do. A check pilot then covers the remaining
          subjects with you and certifies the test. <Cite>§135.293(a)</Cite>
        </p>
        <Op op="submit_test" id={taking.id} className="space-y-6">
          {taking.questions.map((q, i) => (
            <fieldset key={q.id} className="panel p-4">
              <legend className="sr-only">Question {i + 1}</legend>
              <p className="mb-1 text-sm text-muted">
                {i + 1} of {taking.questions.length} · {SUBJECTS[q.subject].name}
              </p>
              <p className="mb-3 font-bold">{q.text}</p>
              <div className="space-y-2">
                {q.choices.map((c, n) => (
                  <label key={n} className="flex items-start gap-2">
                    <input type="radio" name={`q${i}`} value={n} required className="mt-1.5" /> <span>{c}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
          <Button type="submit">Submit test</Button>
        </Op>
      </>
    );

  const test = tests.find((t) => t.id === query.record && t.submittedOn);
  const check = checks.find((c) => c.id === query.record);
  // Until a check pilot is done with a passed test, the pilot sees the score and not the answers.
  if (test || check)
    return (
      <>
        {back}
        {test ? <TestRecord test={test} pilot={p} orgName={orgName} answers={operator || test.status === "certified" || test.status === "failed"} /> : <CheckRecord check={check!} pilot={p} orgName={orgName} />}
      </>
    );

  const steps = walkthrough(state, p, today);
  const todo = steps.filter((x) => x.state !== "done");
  const done = steps.filter((x) => x.state === "done");
  const defs = itemDefs(state);
  const records = [
    ...tests.filter((t) => t.submittedOn).map((t) => ({ id: t.id, on: t.completedOn ?? t.submittedOn!, name: "Knowledge test", result: `${TEST_STATUS[t.status]}, ${t.score}%` })),
    ...checks.map((c) => ({ id: c.id, on: c.date, name: CHECK_NAME[c.item], result: c.passed ? "Passed" : "Not passed" })),
  ].sort((a, b) => b.on.localeCompare(a.on));

  const signOff = (what: string) => (
    <>
      <div className="grid gap-3 sm:grid-cols-3">
        <Label text="Check pilot's name *">
          <input name="checkPilot" required maxLength={80} autoComplete="off" className={inputClass} />
        </Label>
        <Label text="Pilot certificate number *">
          <input name="certificate" required maxLength={40} autoComplete="off" className={inputClass} />
        </Label>
        <Label text="Date completed *">
          <input type="date" name="date" required max={today} defaultValue={today} className={inputClass} />
        </Label>
      </div>
      <Tick name="attested" required>
        I am the check pilot named here, authorized for {orgName} under part 135. I gave {p.name} this {what}, and the result above is mine.
      </Tick>
    </>
  );

  const Certify = ({ test: t }: { test: WithId<Test> }) => (
    <Op op="certify_test" id={t.id}>
      <p>
        <Link href={`${here}?record=${t.id}`}>Read the test and answers</Link>. Score {t.score}%, pass mark {t.passMark}%.
      </p>
      {missed(t).length > 0 && (
        <div>
          <p className="mb-1 font-bold">Missed questions</p>
          <ul className="list-disc space-y-2 pl-6">
            {missed(t).map((q) => (
              <li key={q.id}>
                {q.text}
                <span className="block text-muted">
                  Correct: {q.choices[q.answer]}. {q.why} {q.cite && <Cite>{q.cite}</Cite>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <fieldset>
        <legend className="mb-2 font-bold">How each subject was covered</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {subjectsFor(p).map((k) => (
            <Label
              key={k}
              text={
                <>
                  {SUBJECTS[k].name} <Cite>{SUBJECTS[k].cite}</Cite> *
                </>
              }
            >
              <select name={`cover_${k}`} required defaultValue="" className={inputClass}>
                <option value="" disabled>
                  Choose…
                </option>
                {coverageChoices(t, k).map((c) => (
                  <option key={c} value={c}>
                    {COVERAGE[c]}
                  </option>
                ))}
              </select>
            </Label>
          ))}
        </div>
      </fieldset>
      {missed(t).length > 0 && (
        <Tick name="reviewed" required>
          The missed questions were reviewed with the pilot.
        </Tick>
      )}
      {signOff("test")}
      <Button type="submit">Certify the knowledge test</Button>
    </Op>
  );

  const CheckForm = ({ item }: { item: FlightItem }) => (
    <Op op="record_check">
      <input type="hidden" name="item" value={item} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Label text="Aircraft type *">
          <input name="aircraft" required maxLength={60} autoComplete="off" placeholder="Cessna 208B" className={inputClass} />
        </Label>
        <Label text={item === "299" ? "Route and airports *" : "Simulator or training device, if used"}>
          <input name="details" required={item === "299"} maxLength={300} autoComplete="off" className={inputClass} />
        </Label>
      </div>
      <div className="space-y-2">
        {maneuversFor(item, p).map((m) => (
          <fieldset key={m.key} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 border-b border-line py-2">
            <legend className="sr-only">{m.name}</legend>
            <span className="max-w-xl">
              <Cited text={m.name} />
              {m.required && <span className="text-muted"> (needed to pass)</span>}
            </span>
            <span className="flex flex-wrap gap-4">
              {(Object.keys(MARK) as Mark[]).map((k) => (
                <label key={k} className="flex items-center gap-1.5">
                  <input type="radio" name={`mark_${m.key}`} value={k} required /> {MARK[k]}
                </label>
              ))}
            </span>
          </fieldset>
        ))}
      </div>
      <fieldset className="flex flex-wrap gap-4">
        <legend className="mb-1 font-bold">Result *</legend>
        <label className="flex items-center gap-1.5">
          <input type="radio" name="result" value="pass" required /> Passed
        </label>
        <label className="flex items-center gap-1.5">
          <input type="radio" name="result" value="fail" required /> Not passed
        </label>
      </fieldset>
      {item === "297" && (
        <Tick name="alsoCompetency">
          Also count this as the competency check for this type of aircraft (<Cite>§135.293(d)</Cite>)
        </Tick>
      )}
      <Label text="Notes">
        <textarea name="notes" rows={2} maxLength={1000} className={inputClass} />
      </Label>
      {signOff("check")}
      <Button type="submit">Record {CHECK_NAME[item].toLowerCase()}</Button>
    </Op>
  );

  /** The form or link that finishes a step. */
  const Act = ({ step }: { step: Step }): ReactNode => {
    const a = step.action;
    if (a.kind === "take")
      return (
        <div className="flex flex-wrap items-center gap-3">
          <Link href={`${here}?test=${a.test}`} className={buttonClass("primary")}>
            {operator ? "Take it on this device" : "Start the test"}
          </Link>
          {operator && (
            <Op op="withdraw_test" id={a.test} className="inline">
              <Button type="submit" variant="quiet">
                Withdraw the test
              </Button>
            </Op>
          )}
        </div>
      );
    if (!operator) return null;
    switch (a.kind) {
      case "profile":
        return (
          <Op op="profile" className="flex flex-wrap items-end gap-3">
            <Label text="Aircraft *">
              <select name="aircraft" required defaultValue={p.aircraft ?? "airplane"} className={inputClass}>
                {Object.entries(AIRCRAFT).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </Label>
            <Label text="Authorized for IFR? *">
              <select name="ifr" required defaultValue={p.ifr === false ? "no" : "yes"} className={inputClass}>
                <option value="yes">Yes</option>
                <option value="no">No, VFR only</option>
              </select>
            </Label>
            <Button type="submit">Confirm</Button>
          </Op>
        );
      case "assign":
        return p.aircraft === undefined || p.ifr === undefined ? (
          <p>Confirm what this pilot flies first.</p>
        ) : (
          <Op op="assign_test" className="flex flex-wrap items-end gap-3">
            <Label text="Pass mark (%) *">
              <input name="passMark" type="number" min={1} max={100} required defaultValue={TEST_LIMITS.defaultPassMark} className={inputClass} />
            </Label>
            <Button type="submit">Assign the test</Button>
            <span className="w-full text-muted">The regulation sets no pass mark. Use the one in your training program.</span>
          </Op>
        );
      case "certify": {
        const t = tests.find((x) => x.id === a.test)!;
        return (
          <>
            <Certify test={t} />
            <Op op="withdraw_test" id={t.id} className="mt-3">
              <Button type="submit" variant="quiet">
                Withdraw the test
              </Button>
            </Op>
          </>
        );
      }
      case "check":
        return <CheckForm item={a.item} />;
      case "medical":
        return (
          <Op op="medical">
            <div className="grid gap-3 sm:grid-cols-2">
              <Label text="Class *">
                <select name="class" required defaultValue="second" className={inputClass}>
                  <option value="first">First class</option>
                  <option value="second">Second class</option>
                </select>
              </Label>
              <Label text="Date of examination *">
                <input type="date" name="examOn" required max={today} className={inputClass} />
              </Label>
            </div>
            <Tick name="over40">The pilot was 40 or older on that date</Tick>
            {p.seat === "PIC" && (
              <Tick name="atpRequired">
                Flies as pilot in command where an airline transport pilot certificate is required, such as passenger flights in a turbojet or in an airplane with 10 or more passenger seats (
                <Cite>§135.243(a)</Cite>)
              </Tick>
            )}
            <Button type="submit">Work out and save the expiry date</Button>
          </Op>
        );
      case "date":
        return (
          <Op op="entry" className="flex flex-wrap items-end gap-3">
            <input type="hidden" name="item" value={step.key} />
            <Label text={defs.find((d) => d.key === step.key)!.months > 0 ? "Date completed *" : "Expires on *"}>
              <input type="date" name="date" required max={defs.find((d) => d.key === step.key)!.months > 0 ? today : undefined} className={inputClass} />
            </Label>
            <Button type="submit">Save</Button>
          </Op>
        );
    }
  };

  const StepRow = ({ step, n, open }: { step: Step; n?: number; open?: boolean }) => {
    const def = defs.find((d) => d.key === step.key);
    const st = step.standing;
    return (
      <details className="group border-t border-line py-4 first:border-t-0" open={open}>
        <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-3">
          <span className="min-w-0">
            <b>
              <Opens />
              {n !== undefined && `Step ${n}. `}
              {step.title}
            </b>
            <span className="block text-sm text-muted">{def && st?.due ? nextText(def, st) : `Next to act: ${step.who.toLowerCase()}`}</span>
          </span>
          {st && <Pill status={st.status} />}
        </summary>
        <div className="mt-3 space-y-4 text-sm">
          <p className="max-w-[72ch]">
            {st?.status === "na" ? "Marked as not applicable to this pilot." : operator ? step.operator : step.pilot} {step.cite && <Cite>{step.cite}</Cite>}
          </p>
          <Act step={step} />
        </div>
      </details>
    );
  };

  const credits = state.credits.filter((x) => x.pilot === p.id);
  const pending = credits.filter((x) => x.status === "submitted");
  const claimable = itemsFor(p, defs);

  const creditText = (x: Credit) =>
    x.medical
      ? `${x.medical.class === "first" ? "First" : "Second"}-class medical examination on ${x.date}, ${x.medical.over40 ? "40 or older" : "under 40"} on that date`
      : `${x.date}, given by ${x.givenBy} (${PROVIDER[x.provider!].toLowerCase()})`;

  const Decide = ({ credit: x }: { credit: WithId<Credit> }) => {
    const basis = creditBasis(x);
    return (
      <div className="space-y-4 border-t border-line py-4 text-sm first:border-t-0">
        <p>
          <b>{x.name}</b>
          <span className="block">{creditText(x)}</span>
          {x.notes && <span className="block text-muted">{x.notes}</span>}
        </p>
        {"blocked" in basis ? (
          <p className="max-w-[72ch] font-bold">
            <Cited text={basis.blocked} />
          </p>
        ) : (
          <Op op="decide_credit" id={x.id}>
            <input type="hidden" name="decision" value="credit" />
            <Tick name="confirmed" required>
              <Cited text={basis.confirm} />
            </Tick>
            {x.medical && p.seat === "PIC" && (
              <Tick name="atpRequired">
                Flies as pilot in command where an airline transport pilot certificate is required (<Cite>§135.243(a)</Cite>)
              </Tick>
            )}
            <div className="flex flex-wrap items-end gap-3">
              <Label text="Your name *">
                <input name="decidedBy" required maxLength={80} autoComplete="name" className={inputClass} />
              </Label>
              <Button type="submit">Credit it</Button>
            </div>
          </Op>
        )}
        <Op op="decide_credit" id={x.id} className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="decision" value="decline" />
          <Label text="Your name *">
            <input name="decidedBy" required maxLength={80} autoComplete="name" className={inputClass} />
          </Label>
          <Label text="Reason, shown to the pilot *">
            <input name="reason" required maxLength={500} autoComplete="off" className={inputClass} />
          </Label>
          <Button type="submit" variant="quiet">
            Decline
          </Button>
        </Op>
      </div>
    );
  };

  return (
    <>
      <Notice error={query.error} />
      {desk && (
        <p className="mb-4 text-sm">
          <Link href={desk}>Back to the desk</Link>
        </p>
      )}
      <PageTitle kicker={`${orgName} · as of ${today}`}>{p.name}</PageTitle>
      <p className="mb-6 max-w-[72ch]">
        {SEATS[p.seat]}
        {p.aircraft && ` · ${AIRCRAFT[p.aircraft]}`}
        {p.ifr !== undefined && ` · ${p.ifr ? "IFR" : "VFR only"}`}
        {p.archivedOn && " · Archived"}
      </p>

      {operator && pending.length > 0 && (
        <Card title="Submitted for your decision">
          {pending.map((x) => (
            <Decide key={x.id} credit={x} />
          ))}
        </Card>
      )}

      <Card title={todo.length ? "What to do next" : "Nothing to do now"} aside={`${done.length} of ${steps.length} done`}>
        {todo.length === 0 ? (
          <p className="text-sm">Every tracked item is current. The next one due is under Done.</p>
        ) : (
          todo.map((x, i) => <StepRow key={x.key} step={x} n={i + 1} open={i === 0} />)
        )}
      </Card>

      {done.length > 0 && (
        <Card title="Done">
          {done.map((x) => (
            <StepRow key={x.key} step={x} />
          ))}
        </Card>
      )}

      <Card title="Training completed elsewhere">
        <p className="mb-3 max-w-[72ch] text-sm">
          <Cited
            text={`${operator ? "The pilot" : "You"} can submit training, a test, a check or a new medical certificate here. It counts only after ${orgName} reviews and credits it. Training from another part 135 carrier or a part 142 training center can be credited only under a contract or other arrangement (§135.324).`}
          />
        </p>
        {credits.length > 0 && (
          <ul className="mb-3 text-sm">
            {credits.map((x) => (
              <li key={x.id} className="border-t border-line py-2 first:border-t-0">
                <span className="flex flex-wrap items-center justify-between gap-3">
                  <b>{x.name}</b>
                  <Tag tone={x.status === "credited" ? "ok" : x.status === "declined" ? "danger" : "muted"}>{CREDIT_STATUS[x.status]}</Tag>
                </span>
                <span className="block">{creditText(x)}</span>
                {x.decidedOn && (
                  <span className="block text-muted">
                    Decided {x.decidedOn} by {x.decidedBy}
                    {x.reason && `: ${x.reason}`}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
        {!p.archivedOn && (
          <>
            <details className="border-t border-line py-3 text-sm">
              <summary className="cursor-pointer font-bold">Submit training, a test or a check</summary>
              <Op op="submit_credit" className="mt-3 grid gap-3 sm:grid-cols-2">
                <Label text="What was completed *">
                  <select name="item" required defaultValue="" className={inputClass}>
                    <option value="" disabled>
                      Choose…
                    </option>
                    {claimable
                      .filter((d) => d.key !== "medical")
                      .map((d) => (
                        <option key={d.key} value={d.key}>
                          {d.name}
                        </option>
                      ))}
                  </select>
                </Label>
                <Label text="Date completed, or expiry date for an item that has one *">
                  <input type="date" name="date" required className={inputClass} />
                </Label>
                <Label text="Who gave it *">
                  <select name="provider" required defaultValue="" className={inputClass}>
                    <option value="" disabled>
                      Choose…
                    </option>
                    {Object.entries(PROVIDER).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </Label>
                <Label text="Name of the instructor, check pilot or training center *">
                  <input name="givenBy" required maxLength={120} autoComplete="off" className={inputClass} />
                </Label>
                <Label text="Notes">
                  <input name="notes" maxLength={500} autoComplete="off" className={inputClass} />
                </Label>
                <div className="self-end">
                  <Button type="submit" variant="quiet">
                    Submit for credit
                  </Button>
                </div>
              </Op>
            </details>
            <details className="border-t border-line py-3 text-sm">
              <summary className="cursor-pointer font-bold">Submit a new medical certificate</summary>
              <Op op="submit_credit" className="mt-3 space-y-3">
                <input type="hidden" name="item" value="medical" />
                <div className="grid gap-3 sm:grid-cols-2">
                  <Label text="Class *">
                    <select name="class" required defaultValue="second" className={inputClass}>
                      <option value="first">First class</option>
                      <option value="second">Second class</option>
                    </select>
                  </Label>
                  <Label text="Date of examination *">
                    <input type="date" name="date" required max={today} className={inputClass} />
                  </Label>
                </div>
                <Tick name="over40">{operator ? "The pilot was" : "I was"} 40 or older on that date</Tick>
                <Button type="submit" variant="quiet">
                  Submit medical certificate
                </Button>
              </Op>
            </details>
          </>
        )}
      </Card>

      <Card title="Test and check records">
        {records.length === 0 ? (
          <p className="text-sm text-muted">None recorded here yet.</p>
        ) : (
          <ul className="text-sm">
            {records.map((r) => (
              <li key={r.id} className="flex flex-wrap justify-between gap-3 border-t border-line py-2 first:border-t-0">
                <Link href={`${here}?record=${r.id}`}>{r.name}</Link>
                <span>{r.result}</span>
                <span className="tabular-nums text-muted">{r.on}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 max-w-[72ch] text-sm text-muted">
          These records are for {orgName} only. Each certificate holder a pilot flies for keeps its own.
        </p>
      </Card>

      {operator && (
        <Card title="What this pilot flies">
          {p.aircraft !== undefined && p.ifr !== undefined ? (
            <div className="text-sm">
              <Act step={{ action: { kind: "profile" } } as Step} />
            </div>
          ) : (
            <p className="text-sm text-muted">Confirm this in step 1.</p>
          )}
        </Card>
      )}

      {operator && !p.archivedOn && (
        <Card title={`${p.name}'s private link`}>
          <p className="mb-4 max-w-[72ch] text-sm">
            With this link the pilot can see this page, take the knowledge test and submit training for you to credit, with no account. Anyone who has the link can do the same, so send it only to the pilot.
          </p>
          {link === null ? (
            <p className="text-sm">Save this trial desk to your organization to create one.</p>
          ) : (
            <>
              {link && (
                <Label text={`Works until ${p.link?.expiresOn}`}>
                  <input readOnly value={link} className={inputClass} aria-label="Private link" />
                </Label>
              )}
              <div className="mt-3 flex flex-wrap gap-3">
                <Op op="create_link" className="inline">
                  <Button type="submit" variant={link ? "quiet" : "primary"}>
                    {link ? "Replace with a new link" : "Create the link"}
                  </Button>
                </Op>
                {link && (
                  <Op op="revoke_link" className="inline">
                    <Button type="submit" variant="quiet">
                      Turn the link off
                    </Button>
                  </Op>
                )}
              </div>
            </>
          )}
        </Card>
      )}

      <p className="max-w-[80ch] text-sm text-muted">
        The desk tracks and records. It does not decide whether a pilot may fly. Your approved training program and operations specifications govern, and the director of operations or chief pilot
        stays responsible.
      </p>
    </>
  );
}

const Fact = ({ name, children }: { name: string; children: ReactNode }) => (
  <div className="border-b border-line py-1.5">
    <dt className="text-sm text-muted">{name}</dt>
    <dd>{children}</dd>
  </div>
);

/** A knowledge test as a record that can be printed for the pilot's file. */
function TestRecord({ test: t, pilot, orgName, answers }: { test: WithId<Test>; pilot: Pilot; orgName: string; answers: boolean }) {
  return (
    <>
      <PageTitle kicker={orgName}>Knowledge test record</PageTitle>
      <dl className="mb-6 grid gap-x-8 sm:grid-cols-2">
        <Fact name="Pilot">{pilot.name}</Fact>
        <Fact name="Requirement">
          <Cite>§135.293(a)</Cite>
        </Fact>
        <Fact name="Result">{TEST_STATUS[t.status]}</Fact>
        <Fact name="Written score">
          {t.score}%, pass mark {t.passMark}%
        </Fact>
        <Fact name="Written part submitted">{t.submittedOn}</Fact>
        <Fact name="Completed">{t.completedOn ?? "Not certified"}</Fact>
        {t.certifiedBy && (
          <Fact name="Certified by check pilot">
            {t.certifiedBy.name}, certificate {t.certifiedBy.certificate}
          </Fact>
        )}
      </dl>
      {t.coverage && (
        <Card title="Subjects covered">
          <ul className="text-sm">
            {(Object.keys(t.coverage) as Subject[]).map((k) => (
              <li key={k} className="flex flex-wrap justify-between gap-3 border-t border-line py-2 first:border-t-0">
                <span>
                  {SUBJECTS[k].name} <Cite>{SUBJECTS[k].cite}</Cite>
                </span>
                <span>{COVERAGE[t.coverage![k]!]}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {answers ? (
        <Card title="Questions and answers">
          <ol className="list-decimal space-y-4 pl-6 text-sm">
            {t.questions.map((q, i) => {
              const right = t.answers![i] === q.answer;
              return (
                <li key={q.id}>
                  <b>{q.text}</b> {right ? <Tag tone="ok">Correct</Tag> : <Tag tone="danger">Missed</Tag>}
                  <span className="block">Answered: {q.choices[t.answers![i]!]}</span>
                  {!right && <span className="block">Correct: {q.choices[q.answer]}</span>}
                  <span className="block text-muted">
                    {q.why} {q.cite && <Cite>{q.cite}</Cite>}
                  </span>
                </li>
              );
            })}
          </ol>
        </Card>
      ) : (
        <p className="text-sm">The answers appear here once the check pilot has certified the test.</p>
      )}
    </>
  );
}

/** A flight check as a record that can be printed for the pilot's file. */
function CheckRecord({ check: c, pilot, orgName }: { check: WithId<Check>; pilot: Pilot; orgName: string }) {
  // The form's parts can depend on what the pilot flew then, so list what was marked.
  const names = new Map((["airplane", "rotorcraft"] as const).flatMap((aircraft) => maneuversFor(c.item, { ...pilot, aircraft }).map((m) => [m.key, m.name])));
  return (
    <>
      <PageTitle kicker={orgName}>{CHECK_NAME[c.item]} record</PageTitle>
      <dl className="mb-6 grid gap-x-8 sm:grid-cols-2">
        <Fact name="Pilot">{pilot.name}</Fact>
        <Fact name="Requirement">
          <Cite>{CHECK_CITE[c.item]}</Cite>
          {c.alsoCompetency && (
            <>
              , also the competency check under <Cite>§135.293(d)</Cite>
            </>
          )}
        </Fact>
        <Fact name="Result">{c.passed ? "Passed" : "Not passed"}</Fact>
        <Fact name="Date">{c.date}</Fact>
        <Fact name="Aircraft type">{c.aircraft}</Fact>
        {c.details && <Fact name={c.item === "299" ? "Route and airports" : "Simulator or training device"}>{c.details}</Fact>}
        <Fact name="Check pilot">
          {c.checkedBy.name}, certificate {c.checkedBy.certificate}
        </Fact>
      </dl>
      <Card title="What was checked">
        <ul className="text-sm">
          {Object.entries(c.marks).map(([k, mark]) => (
            <li key={k} className="flex flex-wrap justify-between gap-3 border-t border-line py-2 first:border-t-0">
              <span>
                <Cited text={names.get(k) ?? k} />
              </span>
              <span>{MARK[mark]}</span>
            </li>
          ))}
        </ul>
      </Card>
      {c.notes && (
        <Card title="Notes">
          <p className="whitespace-pre-wrap text-sm">{c.notes}</p>
        </Card>
      )}
    </>
  );
}
