import { describe, expect, it } from "vitest";
import { deskEnabled, DESKS, findDesk, liveDesk } from "@/programs/desks";
import { afterYearEnd, cycle, daysAfterYearEnd, duty, every, onDates, once, yearly } from "@/programs/desks/definitions/helpers";
import {
  addMonths,
  board,
  buildQuestions,
  completed,
  definitionProblems,
  dueCsv,
  onDueList,
  missedOf,
  nextOccurrence,
  previousOccurrence,
  scheduleText,
  scoreOf,
  standing,
  takerView,
  trainingStanding,
} from "@/programs/desks/rules";
import type { Completion, DutyRecord, State, Subject, Test, WithId } from "@/programs/desks/types";
import { PROGRAMS } from "@/programs";

const TODAY = "2026-12-30";
const done = (date: string, extra: Partial<Completion> = {}): Completion => ({ date, by: "Pat Lee", ...extra });
const rec = (...history: Completion[]): DutyRecord => ({ history });
const D = (schedule: ReturnType<typeof every>) => duty({ key: "d", name: "Duty", cite: "Rule", schedule, who: "Someone" });

describe("every definition", () => {
  it("is sound", () => {
    for (const def of DESKS) expect(definitionProblems(def), def.slug).toEqual([]);
  });
  it("has its own address, distinct from every other line", () => {
    const slugs = DESKS.map((d) => d.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    expect(new Set(PROGRAMS.map((p) => p.slug)).size).toBe(PROGRAMS.length);
    // Addresses the site already uses for something else.
    for (const taken of ["fuel-tanks", "part-120", "part-135", "form-990", "books", "app", "admin", "login", "signup", "terms", "privacy", "review", "pilot", "count", "account", "auth", "engagements", "d", "t"]) expect(slugs).not.toContain(taken);
  });
  it("says for every duty and course whether its rule was read, and links federal rules", () => {
    for (const def of DESKS) {
      expect(def.reviewed.length, def.slug).toBeGreaterThan(40);
      for (const item of [...def.duties, ...def.courses]) {
        expect(typeof item.checked, `${def.slug}/${item.key}`).toBe("boolean");
        if (/^\d+ CFR /.test(item.cite) && item.checked) expect(item.url, `${def.slug}/${item.key}`).toMatch(/^https:\/\/www\.ecfr\.gov\/current\/title-\d+\/section-/);
      }
    }
  });
  it("names a signer wherever a statement is signed, and words every statement in the first person or as a fact", () => {
    for (const def of DESKS) for (const d of def.duties) if (d.attest) expect(d.who.length, `${def.slug}/${d.key}`).toBeGreaterThan(3);
    for (const def of DESKS) for (const c of def.courses) expect(c.attest, `${def.slug}/${c.key}`).toContain("{name}");
    // Pages put each signer inside a sentence by lowering its first letter, which is safe only on an article.
    for (const def of DESKS) for (const x of [...def.duties, ...def.courses]) expect(x.who, `${def.slug}/${x.key}`).toMatch(/^(The|A|An|Each) /);
  });
  it("keeps the first choice of every starter question as the correct one, with a reason", () => {
    const all = DESKS.flatMap((d) => d.courses.flatMap((c) => c.questions));
    expect(all.length).toBeGreaterThanOrEqual(58);
    expect(new Set(all.map((q) => q.id)).size).toBe(all.length);
    for (const q of all) {
      expect(q.choices.length, q.id).toBe(4);
      expect(q.why.length, q.id).toBeGreaterThan(20);
    }
  });
  it("is off unless DESKS_ENABLED names it", () => {
    expect(deskEnabled("driver-files", {} as NodeJS.ProcessEnv)).toBe(false);
    expect(deskEnabled("driver-files", { DESKS_ENABLED: "injury-log, driver-files" } as unknown as NodeJS.ProcessEnv)).toBe(true);
    expect(deskEnabled("condo-association", { DESKS_ENABLED: "injury-log" } as unknown as NodeJS.ProcessEnv)).toBe(false);
    expect(deskEnabled("condo-association", { DESKS_ENABLED: "all" } as unknown as NodeJS.ProcessEnv)).toBe(true);
    expect(liveDesk("nope", { DESKS_ENABLED: "all" } as unknown as NodeJS.ProcessEnv)).toBeUndefined();
    expect(liveDesk("injury-log", {} as NodeJS.ProcessEnv)).toBeUndefined();
    expect(findDesk("injury-log")?.name).toBe("Injury Log Desk");
  });
});

describe("dates", () => {
  it("adds months, clamping to the month's length", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2024-02-29", 12)).toBe("2025-02-28");
    expect(addMonths("2026-11-15", 3)).toBe("2027-02-15");
  });
  it("finds the next and previous fixed dates", () => {
    expect(nextOccurrence(yearly(3, 1), "2026-12-30")).toBe("2027-03-01");
    expect(nextOccurrence(yearly(3, 1), "2027-03-01")).toBe("2028-03-01");
    expect(nextOccurrence(yearly(3, 1), "2027-03-01", 12, true)).toBe("2027-03-01");
    expect(previousOccurrence(yearly(3, 1), "2027-03-01")).toBe("2026-03-01");
    expect(nextOccurrence(yearly(6, 30, "odd"), "2026-12-30")).toBe("2027-06-30");
    expect(nextOccurrence(yearly(6, 30, "odd"), "2027-06-30")).toBe("2029-06-30");
    expect(nextOccurrence(yearly(12, 31, "even"), "2026-12-31")).toBe("2028-12-31");
    expect(nextOccurrence(onDates([2, 1], [5, 1], [8, 1], [11, 1]), "2026-12-30")).toBe("2027-02-01");
    expect(nextOccurrence({ kind: "monthly", day: 20 }, "2026-12-20")).toBe("2027-01-20");
  });
  it("counts from the end of the fiscal year", () => {
    // The 15th day of the 5th month after the year ends: May 15 for a calendar year, November 15 for a June year end.
    expect(nextOccurrence(afterYearEnd(5, 15), "2026-12-30", 12)).toBe("2027-05-15");
    expect(nextOccurrence(afterYearEnd(5, 15), "2026-12-30", 6)).toBe("2027-11-15");
    expect(nextOccurrence(afterYearEnd(9), "2026-12-30", 6)).toBe("2027-03-31");
    expect(nextOccurrence(daysAfterYearEnd(90), "2026-12-30", 12)).toBe("2027-03-31");
    expect(nextOccurrence(afterYearEnd(0), "2026-12-30", 12)).toBe("2026-12-31");
  });
  it("describes each schedule in words", () => {
    expect(scheduleText(every(30, "days"))).toBe("Every 30 days");
    expect(scheduleText(every(36))).toBe("Every 3 years");
    expect(scheduleText(yearly(3, 1))).toBe("By March 1 each year");
    expect(scheduleText(yearly(6, 30, "odd"))).toBe("By June 30 of each odd-numbered year");
    expect(scheduleText(daysAfterYearEnd(90))).toBe("90 days after the fiscal year ends");
    expect(scheduleText(cycle(0))).toBe("On the date you enter");
  });
});

describe("where a duty stands", () => {
  it("counts an interval from the last completion and has no date before the first", () => {
    const d = D(every(12));
    expect(standing(d, undefined, TODAY, TODAY)).toEqual({ status: "none", last: undefined });
    expect(standing(d, rec(done("2026-01-10")), TODAY, TODAY)).toMatchObject({ status: "soon", due: "2027-01-10", days: 11 });
    expect(standing(d, rec(done("2025-06-01")), TODAY, TODAY)).toMatchObject({ status: "overdue", due: "2026-06-01" });
    expect(standing(D(every(30, "days")), rec(done("2026-12-20")), TODAY, TODAY)).toMatchObject({ status: "soon", due: "2027-01-19" });
  });
  it("shows a fixed date from the day the file was opened, and moves on only when that deadline is met", () => {
    const d = D(yearly(3, 1));
    expect(standing(d, undefined, TODAY, TODAY)).toMatchObject({ status: "upcoming", due: "2027-03-01" });
    // Done early or late, it satisfies the open deadline and the next one is a year on.
    const early = completed(d, undefined, TODAY, done("2027-02-10"));
    expect(early.history[0]!.covers).toBe("2027-03-01");
    expect(standing(d, early, TODAY, "2027-02-11")).toMatchObject({ status: "current", due: "2028-03-01" });
    const late = completed(d, undefined, TODAY, done("2027-04-02"));
    expect(standing(d, late, TODAY, "2027-04-03")).toMatchObject({ due: "2028-03-01" });
    // A completion from before the deadline before it is history only: the open deadline stays open.
    const old = completed(d, undefined, TODAY, done("2026-02-20"));
    expect(old.history[0]!.covers).toBeUndefined();
    expect(standing(d, old, TODAY, TODAY)).toMatchObject({ due: "2027-03-01" });
    expect(standing(d, undefined, TODAY, "2027-03-02")).toMatchObject({ status: "overdue", days: -1 });
  });
  it("uses a date the user entered until the next completion", () => {
    const d = D(every(24));
    const record: DutyRecord = { history: [done("2026-01-10")], due: "2026-07-10" };
    expect(standing(d, record, TODAY, TODAY)).toMatchObject({ status: "overdue", due: "2026-07-10" });
    expect(completed(d, record, TODAY, done("2026-12-29")).due).toBeUndefined();
  });
  it("repeats a date someone else sets by its cycle, and finishes a single date", () => {
    const yearlyState = D(cycle(12));
    expect(standing(yearlyState, undefined, TODAY, TODAY).status).toBe("none");
    const set: DutyRecord = { history: [], due: "2027-11-01" };
    const after = completed(yearlyState, set, TODAY, done("2027-10-15"));
    expect(after).toMatchObject({ due: "2028-11-01", history: [{ covers: "2027-11-01" }] });
    const single = completed(D(cycle(0)), { history: [], due: "2027-05-01" }, TODAY, done("2027-04-01"));
    expect(single.due).toBeUndefined();
    expect(standing(D(cycle(0)), single, TODAY, "2027-06-01").status).toBe("done");
  });
  it("finishes a one-time duty and leaves a duty marked not applicable alone", () => {
    expect(standing(D(once), rec(done("2026-05-01")), TODAY, TODAY).status).toBe("done");
    expect(standing(D(every(12)), { history: [], na: "No custody" }, TODAY, TODAY)).toEqual({ status: "na" });
  });
  it("follows the schedule a unit chose", () => {
    const d = findDesk("rental-tax")!.duties.find((x) => x.key === "periodic")!;
    expect(standing(d, undefined, TODAY, TODAY).due).toBe("2027-01-20");
    expect(standing(d, { history: [], choice: "semiannual" }, "2027-01-21", "2027-01-21").due).toBe("2027-07-20");
  });
  it("counts training from the last completion", () => {
    const c = findDesk("office-safety")!.courses[0]!;
    expect(trainingStanding(c, undefined, TODAY).status).toBe("none");
    expect(trainingStanding(c, [done("2026-01-15")], TODAY)).toMatchObject({ status: "soon", due: "2027-01-15" });
  });
});

const subject = (id: string, kind: Subject["kind"], name: string, extra: Partial<Subject> = {}): WithId<Subject> => ({ id, kind, name, addedOn: "2026-12-01", duties: {}, training: {}, ...extra });

describe("which deadline a completion counts for (found by the beta testers)", () => {
  const d = D(yearly(3, 1));
  it("keeps last year's late filing as history, so this year's deadline does not disappear", () => {
    // The desk is opened on 2026-12-30. Last year's report was filed on 2026-03-02, a day late.
    const late = completed(d, undefined, TODAY, done("2026-03-02"));
    expect(late.history[0]!.covers).toBeUndefined();
    expect(standing(d, late, TODAY, TODAY)).toMatchObject({ status: "upcoming", due: "2027-03-01" });
    // Filed in the deadline's own year, before it, it counts for it.
    expect(completed(d, undefined, TODAY, done("2027-01-15")).history[0]!.covers).toBe("2027-03-01");
  });
  it("does not skip a period when the same completion is entered twice", () => {
    const once = completed(d, undefined, TODAY, done("2027-02-10"));
    const twice = completed(d, once, TODAY, done("2027-02-10"));
    expect(twice.history.map((h) => h.covers)).toEqual(["2027-03-01", undefined]);
    expect(standing(d, twice, TODAY, "2027-02-11")).toMatchObject({ due: "2028-03-01" });
  });
  it("lets the person recording it say which deadline it is for", () => {
    expect(completed(d, undefined, TODAY, done("2026-03-02"), 12, "open").history[0]!.covers).toBe("2027-03-01");
    const earlier = completed(d, undefined, TODAY, done("2027-02-10"), 12, "earlier");
    expect(earlier.history[0]!.covers).toBeUndefined();
    expect(standing(d, earlier, TODAY, "2027-02-11")).toMatchObject({ due: "2027-03-01" });
  });
  it("counts a monthly return filed any time after the previous one fell due", () => {
    const m = duty({ key: "m", name: "Monthly return", cite: "Rule", schedule: { kind: "monthly", day: 20 }, who: "Someone" });
    const filed = completed(m, undefined, "2027-01-02", done("2027-01-04"));
    expect(filed.history[0]!.covers).toBe("2027-01-20");
  });
  it("does not count a report made before its period ended (found in the second test round)", () => {
    // A yearly report due February 1 covers the calendar year before: one dated December 30 is not next year's.
    const feb = D(yearly(2, 1));
    expect(completed(feb, undefined, TODAY, done("2026-12-30")).history[0]!.covers).toBeUndefined();
    expect(completed(feb, undefined, TODAY, done("2027-01-02")).history[0]!.covers).toBe("2027-02-01");
    // A December deadline does not open in January: a renewal dated March is not this cycle's.
    const dec = D(yearly(12, 31, "even"));
    expect(completed(dec, undefined, "2026-01-05", done("2026-03-01")).history[0]!.covers).toBeUndefined();
    expect(completed(dec, undefined, "2026-01-05", done("2026-10-15")).history[0]!.covers).toBe("2026-12-31");
    // Counted from the fiscal year end: last year's return filed on extension is not this year's.
    const f990 = D(afterYearEnd(5, 15));
    const filed = completed(f990, undefined, TODAY, done("2026-11-16"));
    expect(filed.history[0]!.covers).toBeUndefined();
    expect(standing(f990, filed, TODAY, TODAY)).toMatchObject({ due: "2027-05-15" });
    expect(completed(f990, undefined, TODAY, done("2027-02-01")).history[0]!.covers).toBe("2027-05-15");
    // With a March year end, the year the 2027 deadline reports on has not ended in December.
    expect(completed(D(daysAfterYearEnd(90)), undefined, TODAY, done("2026-12-30"), 3).history[0]!.covers).toBeUndefined();
    // A monthly return for November, filed late on December 28, is not December's return.
    const m = duty({ key: "m", name: "Monthly return", cite: "Rule", schedule: { kind: "monthly", day: 20 }, who: "Someone" });
    expect(completed(m, undefined, "2026-12-30", done("2026-12-28")).history[0]!.covers).toBeUndefined();
  });
  it("does not call a duty Current when a deadline passed before the desk was opened and nothing is recorded", () => {
    const d2 = D(yearly(12, 29));
    expect(standing(d2, undefined, TODAY, TODAY)).toMatchObject({ status: "none", due: "2027-12-29", prior: "2026-12-29" });
    // Closer deadlines keep their more urgent status.
    expect(standing(d, undefined, TODAY, TODAY)).toMatchObject({ status: "upcoming", prior: "2026-03-01" });
  });
  it("says so when a deadline passed before the desk was opened and nothing is recorded", () => {
    expect(standing(d, undefined, TODAY, TODAY).prior).toBe("2026-03-01");
    expect(standing(d, completed(d, undefined, TODAY, done("2026-03-02")), TODAY, TODAY).prior).toBeUndefined();
    expect(standing(D(every(12)), undefined, TODAY, TODAY).prior).toBeUndefined();
  });
  it("treats a date someone else sets the same way: an old filing does not move it on", () => {
    const c = D(cycle(12));
    const set: DutyRecord = { history: [], due: "2026-11-01" };
    const old = completed(c, set, TODAY, done("2025-11-05"));
    expect(old).toMatchObject({ due: "2026-11-01", history: [{ date: "2025-11-05" }] });
    expect(old.history[0]!.covers).toBeUndefined();
    const met = completed(c, old, TODAY, done("2026-12-29"));
    expect(met).toMatchObject({ due: "2027-11-01" });
    expect(met.history.at(-1)!.covers).toBe("2026-11-01");
  });
  it("keeps a month-end deadline on the month's end instead of sliding to the 28th", () => {
    const c = D(cycle(1));
    let r: DutyRecord = { history: [], due: "2027-01-31" };
    r = completed(c, r, TODAY, done("2027-01-30"));
    expect(r.due).toBe("2027-02-28");
    r = completed(c, r, TODAY, done("2027-02-27"));
    expect(r.due).toBe("2027-03-31");
    r = completed(c, r, TODAY, done("2027-03-30"));
    expect(r.due).toBe("2027-04-30");
  });
  it("takes the new date of a renewed license from the person, not from the cycle", () => {
    const license = D(cycle(60));
    const expired: DutyRecord = { history: [], due: "2024-08-31" };
    const renewed = completed(license, expired, TODAY, done("2026-12-29"), 12, "auto", "2031-12-29");
    expect(renewed).toMatchObject({ due: "2031-12-29", history: [{ covers: "2024-08-31" }] });
    // A single date (no cycle) with a new date entered stays on the list instead of reading Done.
    const single = completed(D(cycle(0)), { history: [], due: "2027-05-01" }, TODAY, done("2027-04-01"), 12, "auto", "2029-05-01");
    expect(standing(D(cycle(0)), single, TODAY, "2027-06-01")).toMatchObject({ status: "current", due: "2029-05-01" });
  });
});

describe("the board and the export", () => {
  const def = findDesk("tank-inspections")!;
  const state: State = {
    program: { orgId: "o", slug: def.slug, timeZone: "UTC" },
    subjects: [
      subject("org", "org", "Kona Fuel"),
      subject("s1", "unit", "Kailua station", { duties: { "walk-30": rec(done("2026-11-01")), "spill-test": { history: [], na: "Double-walled, monitored" } } }),
      subject("s2", "unit", "=cmd|' /C calc'!A0", { archivedOn: "2026-12-10" }),
      subject("p1", "person", "Sam Cashier", { training: { "class-c": [done("2026-06-01")] } }),
    ],
    items: [{ id: "i1", name: "Air permit", months: 12 }],
    tests: [],
    questions: [],
  };
  state.subjects[0]!.duties["own:i1"] = { history: [], due: "2027-02-01" };

  it("lists each active file's duties, the organization's own deadlines and each person's training", () => {
    const b = board(def, state, TODAY);
    expect(b.rows.find((r) => r.key === "walk-30")!.standing).toMatchObject({ status: "overdue", due: "2026-12-01" });
    expect(b.rows.find((r) => r.key === "own:i1")!.standing).toMatchObject({ status: "upcoming", due: "2027-02-01" });
    expect(b.rows.find((r) => r.key === "course:class-c")!.standing).toMatchObject({ status: "current", due: "2027-06-01" });
    expect(b.rows.some((r) => r.subject.id === "s2")).toBe(false);
    expect(b.counts.overdue).toBe(1);
    expect(b.worst.s1).toBe("overdue");
    expect(b.rows[0]!.key).toBe("walk-30"); // earliest due first
  });
  it("lists and exports what nobody has recorded yet, after the dated items", () => {
    // Found by the beta testers on every desk: "16 Not recorded" beside an empty due list.
    const rows = board(def, state, TODAY).rows.filter(onDueList);
    const unrecorded = rows.filter((r) => !r.standing.due);
    expect(unrecorded.length).toBeGreaterThan(0);
    expect(unrecorded.every((r) => r.standing.status === "none")).toBe(true);
    expect(rows.findIndex((r) => !r.standing.due)).toBeGreaterThan(rows.findLastIndex((r) => !!r.standing.due));
    const line = dueCsv(def, state, TODAY).split("\r\n").find((l) => l.startsWith("Kailua station,") && l.includes(",Not recorded,"));
    expect(line).toMatch(/^Kailua station,[^,]+,[^,]+,,Not recorded,$/);
    // An item marked not applicable is still left off.
    expect(dueCsv(def, state, TODAY)).not.toContain("N/A");
  });
  it("exports names kept from running as formulas, and no signer", () => {
    const live = { ...state, subjects: state.subjects.map((x) => ({ ...x, archivedOn: undefined })) };
    const csv = dueCsv(def, live, TODAY);
    expect(csv.split("\r\n")[0]).toBe("For,Item,Rule,Due,Status,Last done");
    expect(csv).toContain("Kailua station,");
    expect(csv).toContain("Organization,Air permit,");
    expect(csv).not.toContain("Pat Lee");
    expect(csv).not.toMatch(/(^|,)=cmd/m);
  });
});

describe("written tests", () => {
  const def = findDesk("office-safety")!;
  const course = def.courses[0]!;
  const state: State = { program: { orgId: "o", slug: def.slug, timeZone: "UTC" }, subjects: [subject("org", "org", "Hilo Dental"), subject("p1", "person", "Ana Reyes"), subject("p2", "person", "Kai Mahoe")], items: [], tests: [], questions: [] };
  const first = (max: number) => max - 1;

  it("builds a test from the starter bank and the organization's own questions, with choices shuffled", () => {
    const own = { ...state, questions: [{ id: "q1", course: course.key, text: "Where is our eyewash station?", choices: ["Sterilization room", "Front desk"], why: "See the office plan." }] };
    const asked = buildQuestions(course, own, "p1", first);
    expect(asked).toHaveLength(course.perTest + 1);
    expect(asked.at(-1)).toMatchObject({ id: "q1", own: true });
    for (const q of asked) {
      const source = [...course.questions, ...own.questions].find((x) => x.id === q.id)!;
      expect(q.choices[q.answer]).toBe(source.choices[0]);
      expect([...q.choices].sort()).toEqual([...source.choices].sort());
    }
  });
  it("prefers questions the person has not been asked", () => {
    const before: Test = { subject: "p1", course: course.key, status: "failed", questions: buildQuestions(course, state, "p1", first), passMark: 80, assignedOn: TODAY };
    const again = buildQuestions(course, { ...state, tests: [{ ...before, id: "t1" }] }, "p1", first);
    const unseen = course.questions.length - course.perTest;
    expect(again.filter((q) => !before.questions.some((b) => b.id === q.id))).toHaveLength(unseen);
  });
  it("rounds a score down", () => {
    const asked = buildQuestions(course, state, "p1", first);
    const right = asked.map((q) => q.answer);
    expect(scoreOf(asked, right)).toBe(100);
    expect(scoreOf(asked.slice(0, 3), [right[0]!, right[1]!, (right[2]! + 1) % 4])).toBe(66);
  });

  it("gives a test-taker their questions without the answers, and nobody else's anything", () => {
    const asked = buildQuestions(course, state, "p1", first);
    const waiting: WithId<Test> = { id: "t1", subject: "p1", course: course.key, status: "assigned", questions: asked, passMark: 80, assignedOn: TODAY };
    const others: WithId<Test> = { ...waiting, id: "t2", subject: "p2" };
    const view = takerView(def, { ...state, tests: [waiting, others] }, state.subjects[1]!, "Hilo Dental", TODAY);
    expect(view.tests).toHaveLength(1);
    expect(view.tests[0]!.questions).toHaveLength(asked.length);
    const sent = JSON.stringify(view);
    expect(sent).not.toContain('"answer"');
    expect(sent).not.toContain('"why"');
    expect(sent).not.toContain("Kai Mahoe");
    for (const q of asked) expect(sent).not.toContain(q.why);
  });
  it("shows what was missed, with the right answer, only once the test is submitted", () => {
    const asked = buildQuestions(course, state, "p1", first);
    const answers = asked.map((q, i) => (i === 0 ? (q.answer + 1) % q.choices.length : q.answer));
    const taken: WithId<Test> = { id: "t1", subject: "p1", course: course.key, status: "failed", questions: asked, passMark: 100, assignedOn: TODAY, submittedOn: TODAY, answers, score: scoreOf(asked, answers) };
    expect(missedOf(taken)).toEqual([{ text: asked[0]!.text, given: asked[0]!.choices[answers[0]!], correct: asked[0]!.choices[asked[0]!.answer], why: asked[0]!.why, cite: asked[0]!.cite }]);
    const view = takerView(def, { ...state, tests: [taken] }, state.subjects[1]!, "Hilo Dental", TODAY);
    expect(view.tests[0]).toMatchObject({ status: "failed", score: taken.score });
    expect(view.tests[0]!.questions).toBeUndefined();
    expect(view.tests[0]!.missed).toHaveLength(1);
    const withdrawn = takerView(def, { ...state, tests: [{ ...taken, status: "withdrawn" }] }, state.subjects[1]!, "Hilo Dental", TODAY);
    expect(withdrawn.tests).toEqual([]);
  });
});
