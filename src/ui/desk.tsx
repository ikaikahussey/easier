import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { deskAction } from "@/app/desks/actions";
import { NotFoundError, type Actor } from "@/core/services/context";
import { isTrial } from "@/core/services/trials";
import { todayIn } from "@/programs/part-120/rules";
import { activeOf, board, dutiesFor, fiscalYearEndOf, isFixed, onDueList, openTest, orgOf, scheduleOf, scheduleText, takersOf, trainingStanding, unitsArePeople, type Standing } from "@/programs/desks/rules";
import { getDesk, linkToken, recentLog, takerViewFor, type DeskUser } from "@/programs/desks/service";
import { LIMITS, TEST_STATUS, type Course, type DeskDefinition, type Duty, type State, type Subject, type WithId } from "@/programs/desks/types";
import { Button, buttonClass, Card, inputClass, Notice, PageTitle, Shell } from "./components";
import { Checked, DeskPill, dueText, lowerFirst, MONTHS, RuleLink } from "./desk-parts";
import { TakerPage } from "./desk-taker";
import { Label, Opens, TONE, type Tone } from "./part135-parts";
import { TimeZoneField } from "./part120-desk";
import { TrialBanner } from "./save-trial";
import { siteUrl } from "./site-url";

const LOG_LABEL: Record<string, string> = {
  enrolled: "Desk started",
  trial_records_saved: "Trial records saved",
  subject_added: "File added",
  subject_archived: "File archived",
  subject_restored: "File restored",
  fiscal_year_set: "Fiscal year end set",
  completion_recorded: "Completion recorded",
  due_set: "Due date entered",
  not_applicable: "Marked not applicable",
  applies_again: "Marked applicable again",
  schedule_chosen: "Schedule chosen",
  item_added: "Own deadline added",
  item_archived: "Own deadline removed",
  training_recorded: "Training recorded",
  question_added: "Test question added",
  question_archived: "Test question removed",
  test_assigned: "Test assigned",
  test_withdrawn: "Test withdrawn",
  test_submitted: "Test submitted",
  test_certified: "Test certified",
  link_created: "Test-taker link created",
  link_revoked: "Test-taker link turned off",
};

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export type DeskQuery = { error?: string; open?: string; take?: string };

/** A definition-driven desk, for a member of the organization or for a visitor with a trial, who can do everything but export and make links. */
export async function DeskPage({ def, user, actor, orgId, base, query }: { def: DeskDefinition; user: DeskUser; actor?: Actor; orgId: string; base: string; query: DeskQuery }) {
  const trial = isTrial(user);
  const { error, open, take } = query;
  const desk = await getDesk(user, def.slug, orgId).catch((e) => {
    if (e instanceof NotFoundError) notFound();
    throw e;
  });

  /** A form that posts one operation back to this page. */
  const Op = ({ op, id, hidden, className, children }: { op: string; id?: string; hidden?: Record<string, string>; className?: string; children: ReactNode }) => (
    <form action={deskAction} className={className ?? "flex flex-wrap items-end gap-3"}>
      <input type="hidden" name="desk" value={def.slug} />
      <input type="hidden" name="orgId" value={orgId} />
      <input type="hidden" name="op" value={op} />
      {id && <input type="hidden" name="id" value={id} />}
      {Object.entries(hidden ?? {}).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      {children}
    </form>
  );

  if (!desk.state) {
    return (
      <Shell actor={actor}>
        <Notice error={error} />
        <PageTitle kicker={desk.orgName}>{def.name}</PageTitle>
        <Card title="Start this desk">
          <p className="mb-4 max-w-2xl text-sm text-muted">
            {def.audience}. {def.tagline} The desk is a record and a calendar: {def.signedBy} stays responsible for each item.
          </p>
          <Op op="enroll">
            <TimeZoneField text="Time zone for dates *" />
            <Button type="submit">Start the desk</Button>
          </Op>
        </Card>
      </Shell>
    );
  }

  const s: State = desk.state;
  const today = todayIn(s.program.timeZone, new Date());

  // A test taken on the organization's own device: the same page a link opens, and nothing of the desk around it.
  // Once it is submitted the same address shows the result and the missed questions, as the test page promises.
  const taking = take ? s.tests.find((t) => t.id === take && t.status !== "withdrawn") : undefined;
  if (taking) {
    const view = await takerViewFor(user, def.slug, orgId, taking.subject);
    return (
      <Shell actor={actor}>
        <TakerPage
          view={view}
          here={`${base}?take=${taking.id}`}
          action={deskAction}
          hidden={{ desk: def.slug, orgId, op: "submit_test", subject: taking.subject }}
          query={{ test: taking.id, error }}
          back={{ href: `${base}?open=${taking.subject}`, text: "Back to the desk" }}
        />
      </Shell>
    );
  }

  const b = board(def, s, today);
  const org = orgOf(s);
  const units = activeOf(s, "unit");
  const takers = takersOf(def, s);
  const people = unitsArePeople(def) ? [] : takers;
  const archived = s.subjects.filter((x) => x.archivedOn);
  const fye = fiscalYearEndOf(s);
  const usesFiscalYear = def.duties.some((d) => [d.schedule, ...Object.values(d.choices ?? {}).map((c) => c.schedule)].some((x) => x.kind === "after-year-end"));
  const log = await recentLog(user, def.slug, orgId);
  const nameOf = (x: Subject) => (x.kind === "org" ? "Organization" : x.name);
  const waiting = s.tests.filter((t) => t.status === "submitted").flatMap((t) => {
    const who = takers.find((x) => x.id === t.subject);
    return who ? [{ t, who, course: def.courses.find((c) => c.key === t.course) }] : [];
  });
  const origin = siteUrl();

  const TILES: [keyof typeof b.counts, string, Tone][] = [
    ["overdue", "Overdue", "danger"],
    ["soon", `Due in ${LIMITS.soonDays} days`, "warn"],
    ["upcoming", `Due in ${LIMITS.soonDays + 1} to ${LIMITS.upcomingDays} days`, "muted"],
    ["none", "Not recorded", "muted"],
  ];

  const standingOf = (subject: WithId<Subject>, key: string): Standing => b.rows.find((r) => r.subject.id === subject.id && r.key === key)?.standing ?? { status: "none" };

  /** One duty in one file: where it stands, the form that records it, and the less common changes folded away. */
  function DutyBlock({ subject, duty }: { subject: WithId<Subject>; duty: Duty }) {
    const record = subject.duties[duty.key];
    const st = standingOf(subject, duty.key);
    const schedule = scheduleOf(duty, record);
    const needsDate = schedule.kind === "cycle" && !record?.due && st.status !== "done";
    return (
      <div className="border-t border-line pt-3">
        <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
          <span>
            <b>{duty.name}</b>{" "}
            <span className="text-muted">
              <RuleLink cite={duty.cite} url={duty.url} />
            </span>
          </span>
          <span className="flex items-baseline gap-2">
            <span className="tabular-nums text-muted">{dueText(st)}</span>
            <DeskPill status={st.status} />
          </span>
        </div>
        <p className="mb-2 max-w-[90ch] text-muted">
          {scheduleText(schedule)}
          {duty.basis === "default" && schedule.kind !== "cycle" && " (this desk's interval; the rule sets none)"}. Done or signed by {lowerFirst(duty.who)}.{duty.note && ` ${duty.note}`}
          {st.last && ` Last recorded ${st.last.date} by ${st.last.by}${st.last.title ? `, ${st.last.title}` : ""}.${st.last.note ? ` Note: ${st.last.note}` : ""}`}
        </p>
        {st.last && st.due && !st.last.covers && (isFixed(schedule) || schedule.kind === "cycle") && (
          <p className="mb-2 max-w-[90ch]">
            The completion dated {st.last.date} is kept as history only: by its date it did not count for the {st.due} deadline, which stays open. If it was for that deadline, record it again
            and choose it under "Counts for".
          </p>
        )}
        {st.prior && (
          <p className="mb-2 max-w-[90ch]">
            The deadline of {st.prior} passed before this desk was opened, and nothing is recorded for it. If it was met, record it below with the date it was done. It is kept as history and the{" "}
            {st.due} deadline stays open.
          </p>
        )}
        {record?.na ? (
          <Op op="applies" id={subject.id} hidden={{ duty: duty.key }}>
            <span className="pb-2">Not applicable: {record.na}</span>
            <Button type="submit" variant="quiet">
              It applies again
            </Button>
          </Op>
        ) : needsDate ? (
          <Op op="due" id={subject.id} hidden={{ duty: duty.key }}>
            <Label text="Next due date *">
              <input type="date" name="due" required className={inputClass} />
            </Label>
            <Button type="submit" variant="quiet">
              Save the due date
            </Button>
          </Op>
        ) : (
          <Op op="complete" id={subject.id} hidden={{ duty: duty.key }} className="grid items-end gap-3 sm:grid-cols-4">
            <Label text="Date completed *">
              <input type="date" name="date" required max={today} defaultValue={today} className={inputClass} />
            </Label>
            <Label text={duty.attest ? "Signer's name *" : "Completed by *"}>
              <input name="by" required maxLength={80} autoComplete="off" className={inputClass} />
            </Label>
            <Label text={duty.attest ? "Signer's title *" : "Title"}>
              <input name="title" required={!!duty.attest} maxLength={80} autoComplete="off" className={inputClass} />
            </Label>
            <Label text="Note">
              <input name="note" maxLength={500} autoComplete="off" className={inputClass} />
            </Label>
            {st.due && (isFixed(schedule) || (schedule.kind === "cycle" && schedule.months > 0)) && (
              <Label text="Counts for">
                <select name="counts" defaultValue="" className={inputClass}>
                  <option value="">Decide from the date completed</option>
                  <option value="open">The deadline of {st.due}</option>
                  <option value="earlier">An earlier deadline (history only)</option>
                </select>
              </Label>
            )}
            {schedule.kind === "cycle" && st.due && (
              <Label text={duty.renews ? "New expiry date *" : "New due date, if it was set for you"}>
                <input type="date" name="next" required={!!duty.renews} className={inputClass} />
              </Label>
            )}
            {duty.attest && (
              <label className="flex items-start gap-2 sm:col-span-4">
                <input type="checkbox" name="attested" required className="mt-1" /> <span>{duty.attest}</span>
              </label>
            )}
            <div className="sm:col-span-4">
              <Button type="submit" variant="quiet">
                Record: {duty.name}
              </Button>
            </div>
          </Op>
        )}
        {!record?.na && (
          <details className="group mt-2">
            <summary className="cursor-pointer text-muted">
              <Opens />
              Change the due date, the schedule, or mark it not applicable
            </summary>
            <div className="mt-2 space-y-3">
              <Op op="due" id={subject.id} hidden={{ duty: duty.key }}>
                <Label text="Next due date (empty to follow the schedule)">
                  <input type="date" name="due" defaultValue={record?.due} className={inputClass} />
                </Label>
                <Button type="submit" variant="quiet">
                  Save the due date
                </Button>
              </Op>
              {duty.choices && (
                <Op op="choice" id={subject.id} hidden={{ duty: duty.key }}>
                  <Label text="Schedule">
                    <select name="choice" defaultValue={record?.choice ?? Object.keys(duty.choices)[0]} className={inputClass}>
                      {Object.entries(duty.choices).map(([k, c]) => (
                        <option key={k} value={k}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </Label>
                  <Button type="submit" variant="quiet">
                    Save the schedule
                  </Button>
                </Op>
              )}
              <Op op="na" id={subject.id} hidden={{ duty: duty.key }}>
                <Label text="Why it does not apply *">
                  <input name="reason" required maxLength={300} autoComplete="off" className={inputClass} />
                </Label>
                <Button type="submit" variant="quiet">
                  Mark not applicable
                </Button>
              </Op>
              {(record?.history.length ?? 0) > 0 && (
                <ul className="list-disc pl-6 text-muted">
                  {record!.history
                    .slice(-12)
                    .reverse()
                    .map((h, i) => (
                      <li key={i}>
                        {h.date}: {h.by}
                        {h.title && `, ${h.title}`}
                        {h.covers ? ` (for the ${h.covers} deadline)` : isFixed(schedule) || schedule.kind === "cycle" ? " (history only)" : ""}
                        {h.note && `. ${h.note}`}
                      </li>
                    ))}
                </ul>
              )}
            </div>
          </details>
        )}
      </div>
    );
  }

  /** One person's training in one course: where it stands, the written test, and the certifier's statement. */
  function CourseBlock({ subject, course }: { subject: WithId<Subject>; course: Course }) {
    const st = trainingStanding(course, subject.training[course.key], today);
    const current = openTest(s, subject.id, course.key);
    const last = s.tests.findLast((t) => t.subject === subject.id && t.course === course.key && t.status !== "withdrawn");
    const statement = course.attest.replaceAll("{name}", subject.name);
    return (
      <div className="border-t border-line pt-3">
        <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
          <span>
            <b>{course.name}</b>{" "}
            <span className="text-muted">
              <RuleLink cite={course.cite} url={course.url} />
            </span>
          </span>
          <span className="flex items-baseline gap-2">
            <span className="tabular-nums text-muted">{dueText(st)}</span>
            <DeskPill status={st.status} />
          </span>
        </div>
        <p className="mb-2 max-w-[90ch] text-muted">
          Certified by {lowerFirst(course.who)}.{st.last && ` Last completed ${st.last.date}, certified by ${st.last.by}${st.last.title ? `, ${st.last.title}` : ""}.`}
          {last?.status === "failed" && ` The last test scored ${last.score}%, below the ${last.passMark}% pass mark. Go over the missed questions together, then assign another.`}
          {last && (last.status === "failed" || last.status === "submitted" || last.status === "certified") && (
            <>
              {" "}
              <Link href={`${base}?take=${last.id}`}>See the result and the missed questions</Link>.
            </>
          )}
        </p>
        {!current && (
          <Op op="assign_test" id={subject.id} hidden={{ course: course.key }}>
            <Label text="Pass mark, percent *">
              <input name="passMark" type="number" required min={1} max={100} defaultValue={course.passMark} inputMode="numeric" className={inputClass} />
            </Label>
            <Button type="submit" variant="quiet">
              Assign the test: {course.name}
            </Button>
          </Op>
        )}
        {current?.status === "assigned" && (
          <div className="flex flex-wrap items-center gap-3">
            <span>{TEST_STATUS.assigned}. They take it from their private link, or here:</span>
            <Link href={`${base}?take=${current.id}`} className={buttonClass("quiet")}>
              Take it on this device: {course.name}
            </Link>
            <Op op="withdraw_test" id={current.id} hidden={{ subject: subject.id }}>
              <Button type="submit" variant="quiet">
                Withdraw it
              </Button>
            </Op>
          </div>
        )}
        {current?.status === "submitted" && (
          <Op op="certify_test" id={current.id} hidden={{ subject: subject.id }} className="grid items-end gap-3 sm:grid-cols-3">
            <p className="sm:col-span-3">
              Passed at {current.score}% on {current.submittedOn}. It counts once {lowerFirst(course.who)} certifies it.
            </p>
            <Label text="Certifier's name *">
              <input name="by" required maxLength={80} autoComplete="off" className={inputClass} />
            </Label>
            <Label text="Certifier's title *">
              <input name="title" required maxLength={80} autoComplete="off" className={inputClass} />
            </Label>
            <Label text="Date completed *">
              <input type="date" name="date" required max={today} min={current.submittedOn} defaultValue={today} className={inputClass} />
            </Label>
            <label className="flex items-start gap-2 sm:col-span-3">
              <input type="checkbox" name="attested" required className="mt-1" /> <span>{statement}</span>
            </label>
            <div className="sm:col-span-3">
              <Button type="submit">Certify the test: {course.name}</Button>
            </div>
          </Op>
        )}
        <details className="group mt-2">
          <summary className="cursor-pointer text-muted">
            <Opens />
            Record this training without the written test
          </summary>
          <Op op="training" id={subject.id} hidden={{ course: course.key }} className="mt-2 grid items-end gap-3 sm:grid-cols-3">
            <Label text="Date completed *">
              <input type="date" name="date" required max={today} className={inputClass} />
            </Label>
            <Label text="Signer's name *">
              <input name="by" required maxLength={80} autoComplete="off" className={inputClass} />
            </Label>
            <Label text="Signer's title *">
              <input name="title" required maxLength={80} autoComplete="off" className={inputClass} />
            </Label>
            <label className="flex items-start gap-2 sm:col-span-3">
              <input type="checkbox" name="attested" required className="mt-1" /> <span>
                {subject.name} completed this training on the date entered, given by {lowerFirst(course.who)}, and I hold the record of it.
              </span>
            </label>
            <div className="sm:col-span-3">
              <Button type="submit" variant="quiet">
                Record training: {course.name}
              </Button>
            </div>
          </Op>
        </details>
      </div>
    );
  }

  /** The private link a person takes tests from. A trial desk has none: its tests are taken on this device. */
  function LinkBlock({ subject }: { subject: WithId<Subject> }) {
    if (trial) return <p className="border-t border-line pt-3 text-muted">Save this desk to your organization to give {subject.name} a private link. Until then, tests are taken on this device.</p>;
    const token = linkToken(s.program, subject, today);
    return (
      <div className="border-t border-line pt-3">
        <p className="mb-2">
          <b>Private link</b>{" "}
          <span className="text-muted">
            {subject.name} needs no account. The link opens their own tests and results and nothing else, and stops working after {LIMITS.linkDays} days. Send it only to them.
          </span>
        </p>
        {token && (
          <div className="mb-3">
            <Label text={`Works until ${subject.link!.expiresOn}`}>
              <input readOnly value={`${origin}/t/${token}`} className={inputClass} aria-label="Private link" />
            </Label>
          </div>
        )}
        <div className="flex flex-wrap gap-3">
          <Op op="create_link" id={subject.id}>
            <Button type="submit" variant="quiet">
              {token ? `Replace ${subject.name}'s link` : `Make a link for ${subject.name}`}
            </Button>
          </Op>
          {token && (
            <Op op="revoke_link" id={subject.id}>
              <Button type="submit" variant="quiet">
                Turn off {subject.name}&apos;s link
              </Button>
            </Op>
          )}
        </div>
      </div>
    );
  }

  function File({ subject }: { subject: WithId<Subject> }) {
    const isTaker = takers.some((t) => t.id === subject.id);
    return (
      <details className="group border-t border-line py-3 first:border-t-0" open={open === subject.id}>
        <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-3">
          <span>
            <Opens />
            <b>{subject.name}</b>
            {subject.detail && <span className="block text-sm text-muted">{subject.detail}</span>}
          </span>
          <DeskPill status={b.worst[subject.id] ?? "na"} />
        </summary>
        <div className="mt-3 space-y-4 text-sm">
          {dutiesFor(def, s, subject).map((d) => (
            <DutyBlock key={d.key} subject={subject} duty={d} />
          ))}
          {isTaker && def.courses.map((c) => <CourseBlock key={c.key} subject={subject} course={c} />)}
          {isTaker && <LinkBlock subject={subject} />}
          <div className="border-t border-line pt-3">
            <Op op="archive" id={subject.id}>
              <Button type="submit" variant="quiet">
                Archive {subject.name}
              </Button>
            </Op>
          </div>
        </div>
      </details>
    );
  }

  const AddFile = ({ kind, singular, detail }: { kind: "unit" | "person"; singular: string; detail?: string }) => (
    <Op op="add" hidden={{ kind }} className="mt-4 flex flex-wrap items-end gap-3 border-t border-line pt-4">
      <Label text={`${cap(singular)} name *`}>
        <input name="name" required maxLength={80} autoComplete="off" className={inputClass} />
      </Label>
      <Label text={detail ?? "Role (optional)"}>
        <input name="detail" maxLength={80} autoComplete="off" className={inputClass} />
      </Label>
      <Button type="submit">Add {singular}</Button>
    </Op>
  );

  return (
    <Shell actor={actor}>
      <Notice error={error} />
      {trial && <TrialBanner program={def.slug} company={desk.company} action={deskAction} />}
      <PageTitle kicker={`${desk.orgName} · as of ${today}`}>{def.name}</PageTitle>
      <p className="mb-6 max-w-[80ch] text-sm text-muted">
        This desk records that each item was done, when, and who signed. Keep the documents themselves in your own files, and enter no Social Security numbers, license numbers, medical details or
        test results here.
      </p>

      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {TILES.map(([k, label, tone]) => (
          <div key={k} className={`panel p-3 ${b.counts[k] > 0 ? TONE[tone].split(" ")[1] : ""}`}>
            <p className="display text-3xl tabular-nums">{b.counts[k]}</p>
            <p className="text-sm">{label}</p>
          </div>
        ))}
      </div>

      {waiting.length > 0 && (
        <Card title="Waiting for you">
          <ul className="text-sm">
            {waiting.map(({ t, who, course }) => (
              <li key={t.id} className="flex flex-wrap justify-between gap-3 border-t border-line py-2 first:border-t-0">
                <span>
                  {course?.name ?? t.course} test passed at {t.score}%, to be certified
                </span>
                <Link href={`${base}?open=${who.id}`}>{who.name}</Link>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card title="Due next" aside={b.rows.some(onDueList) && (trial ? "Save the desk to download due-list.csv" : <a href={`${base}/due-list.csv`}>due-list.csv</a>)}>
        {(() => {
          // Dated items first, then everything with nothing recorded yet: those are the ones most easily missed.
          const due = b.rows.filter(onDueList);
          if (!due.length) return <p className="text-sm text-muted">Nothing is due and nothing is waiting to be recorded.</p>;
          return (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-muted">
                    <th className="py-2 pr-4 font-medium">For</th>
                    <th className="py-2 pr-4 font-medium">Item</th>
                    <th className="py-2 pr-4 font-medium">Due</th>
                    <th className="py-2 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {due.slice(0, 15).map((r) => (
                    <tr key={`${r.subject.id}:${r.key}`} className="border-t border-line align-top">
                      <td className="py-2 pr-4">{r.subject.kind === "org" ? "Organization" : <Link href={`${base}?open=${r.subject.id}`}>{r.subject.name}</Link>}</td>
                      <td className="py-2 pr-4">
                        {r.name}
                        <span className="block text-muted">{r.cite}</span>
                      </td>
                      <td className="py-2 pr-4 tabular-nums">{r.standing.due ?? <span className="text-muted">No date yet</span>}</td>
                      <td className="py-2">
                        <DeskPill status={r.standing.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {due.length > 15 && (
                <p className="mt-2 text-sm text-muted">
                  Showing the first 15 of {due.length}. {trial ? "The saved desk exports them all." : "The CSV has them all."}
                </p>
              )}
            </div>
          );
        })()}
      </Card>

      {org && (
        <Card title="The organization">
          <div className="space-y-4 text-sm">
            {dutiesFor(def, s, org).length === 0 && <p className="text-muted">This desk has no duty owed by the organization as a whole. Add your own deadlines below.</p>}
            {dutiesFor(def, s, org).map((d) => (
              <DutyBlock key={d.key} subject={org} duty={d} />
            ))}
            {usesFiscalYear && (
              <Op op="fiscal_year" className="flex flex-wrap items-end gap-3 border-t border-line pt-3">
                <Label text="Month the fiscal year ends">
                  <select name="month" defaultValue={fye} className={inputClass}>
                    {MONTHS.map((m, i) => (
                      <option key={m} value={i + 1}>
                        {m}
                      </option>
                    ))}
                  </select>
                </Label>
                <Button type="submit" variant="quiet">
                  Save the fiscal year end
                </Button>
              </Op>
            )}
            <div className="border-t border-line pt-3">
              <p className="mb-2">
                <b>Your own deadlines</b> <span className="text-muted">A grant report, a state permit, a policy renewal: anything this desk does not already list.</span>
              </p>
              {s.items
                .filter((i) => !i.archivedOn)
                .map((i) => (
                  <Op key={i.id} op="archive_item" id={i.id} className="mb-2 flex flex-wrap items-center gap-3">
                    <span>{i.name}</span>
                    <Button type="submit" variant="quiet">
                      Stop tracking {i.name}
                    </Button>
                  </Op>
                ))}
              <Op op="add_item">
                <Label text="Name *">
                  <input name="name" required maxLength={80} autoComplete="off" className={inputClass} />
                </Label>
                <Label text="Due date *">
                  <input type="date" name="due" required className={inputClass} />
                </Label>
                <Label text="Repeats every (months, 0 for once) *">
                  <input name="months" type="number" required min={0} max={LIMITS.maxMonths} defaultValue={12} inputMode="numeric" className={inputClass} />
                </Label>
                <Button type="submit" variant="quiet">
                  Add deadline
                </Button>
              </Op>
            </div>
          </div>
        </Card>
      )}

      {def.unit && (
        <Card title={cap(def.unit.plural)}>
          {units.length === 0 && <p className="mb-4 text-sm text-muted">No {def.unit.plural} yet. Add one below.</p>}
          {units.map((u) => (
            <File key={u.id} subject={u} />
          ))}
          <AddFile kind="unit" singular={def.unit.singular} detail={def.unit.detail} />
        </Card>
      )}

      {def.courses.length > 0 && !unitsArePeople(def) && (
        <Card title="People and their tests">
          {people.length === 0 && <p className="mb-4 text-sm text-muted">Nobody yet. Add each person who takes the training.</p>}
          {people.map((p) => (
            <File key={p.id} subject={p} />
          ))}
          <AddFile kind="person" singular="person" />
        </Card>
      )}

      {def.courses.map((c) => {
        const own = s.questions.filter((x) => x.course === c.key && !x.archivedOn);
        return (
          <Card key={c.key} title={`${c.name}: test questions`}>
            <p className="mb-3 max-w-[90ch] text-sm">
              Each test asks {c.perTest} of the {c.questions.length} starter questions, chosen at random with the choices shuffled, plus up to {LIMITS.ownPerTest} of your own. {c.note}
            </p>
            <details className="group mb-3 text-sm">
              <summary className="cursor-pointer text-muted">
                <Opens />
                See the {c.questions.length} starter questions and their answers
              </summary>
              <ol className="mt-2 list-decimal space-y-2 pl-6">
                {c.questions.map((x) => (
                  <li key={x.id}>
                    {x.text}
                    <span className="block text-muted">
                      {x.choices[0]}. {x.why}
                      {x.cite && ` (${x.cite})`}
                    </span>
                  </li>
                ))}
              </ol>
            </details>
            {own.map((x) => (
              <Op key={x.id} op="archive_question" id={x.id} className="mb-2 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-2 text-sm">
                <span>
                  {x.text} <span className="text-muted">{x.choices[0]}</span>
                </span>
                <Button type="submit" variant="quiet">
                  Remove this question
                </Button>
              </Op>
            ))}
            <details className="group text-sm">
              <summary className="cursor-pointer">
                <Opens />
                Add a question about your own workplace
              </summary>
              <Op op="add_question" hidden={{ course: c.key }} className="mt-2 grid gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <Label text="Question *">
                    <input name="text" required maxLength={500} autoComplete="off" className={inputClass} />
                  </Label>
                </div>
                <Label text="Correct answer *">
                  <input name="correct" required maxLength={300} autoComplete="off" className={inputClass} />
                </Label>
                <Label text="Wrong answer *">
                  <input name="wrong1" required maxLength={300} autoComplete="off" className={inputClass} />
                </Label>
                <Label text="Wrong answer">
                  <input name="wrong2" maxLength={300} autoComplete="off" className={inputClass} />
                </Label>
                <Label text="Wrong answer">
                  <input name="wrong3" maxLength={300} autoComplete="off" className={inputClass} />
                </Label>
                <div className="sm:col-span-2">
                  <Label text="Why the answer is right">
                    <input name="why" maxLength={500} autoComplete="off" className={inputClass} />
                  </Label>
                </div>
                <div className="sm:col-span-2">
                  <Button type="submit" variant="quiet">
                    Add question
                  </Button>
                </div>
              </Op>
            </details>
          </Card>
        );
      })}

      {archived.length > 0 && (
        <Card title="Archived">
          {archived.map((x) => (
            <div key={x.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-line py-2 text-sm first:border-t-0">
              <span>
                {nameOf(x)} <span className="text-muted">archived {x.archivedOn}</span>
              </span>
              <Op op="restore" id={x.id}>
                <Button type="submit" variant="quiet">
                  Restore {x.name}
                </Button>
              </Op>
            </div>
          ))}
        </Card>
      )}

      <RulesCard def={def} />

      <Card title="Recent activity">
        <ul className="space-y-1 text-sm">
          {log.map((l, n) => (
            <li key={n} className="flex flex-wrap justify-between gap-3">
              <span>{LOG_LABEL[l.type] ?? l.type}</span>
              <span className="tabular-nums text-muted">{todayIn(s.program.timeZone, new Date(l.at))}</span>
            </li>
          ))}
        </ul>
      </Card>
    </Shell>
  );
}

/** Every rule a desk rests on, when it falls due, and whether its text was read. Shown on the desk and on its public page. */
export function RulesCard({ def }: { def: DeskDefinition }) {
  return (
    <Card title="The rules behind this desk">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-muted">
              <th className="py-2 pr-4 font-medium">Item</th>
              <th className="py-2 pr-4 font-medium">When</th>
              <th className="py-2 font-medium">Who signs</th>
            </tr>
          </thead>
          <tbody>
            {def.duties.map((d) => (
              <tr key={d.key} className="border-t border-line align-top">
                <td className="py-2 pr-4">
                  {d.name}
                  <span className="block text-muted">
                    <RuleLink cite={d.cite} url={d.url} /> · <Checked checked={d.checked} />
                  </span>
                </td>
                <td className="py-2 pr-4">
                  {scheduleText(d.schedule)}
                  {d.basis === "default" && d.schedule.kind !== "cycle" && <span className="block text-muted">This desk&apos;s interval</span>}
                </td>
                <td className="py-2">{d.who}</td>
              </tr>
            ))}
            {def.courses.map((c) => (
              <tr key={c.key} className="border-t border-line align-top">
                <td className="py-2 pr-4">
                  {c.name} training, with a written test
                  <span className="block text-muted">
                    <RuleLink cite={c.cite} url={c.url} /> · <Checked checked={c.checked} />
                  </span>
                </td>
                <td className="py-2 pr-4">
                  {c.months > 0 ? `Every ${c.months} months` : "Once"}
                  {c.basis === "default" && <span className="block text-muted">This desk&apos;s interval</span>}
                </td>
                <td className="py-2">{c.who}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 max-w-[90ch] text-sm">{def.reviewed}</p>
      <p className="mt-2 max-w-[90ch] text-sm">The desk is a record and a calendar. It does not replace the rule, your regulator&apos;s guidance, or the judgment of the person each rule names.</p>
    </Card>
  );
}
