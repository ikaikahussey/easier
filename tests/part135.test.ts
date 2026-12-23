import { describe, expect, it } from "vitest";
import { board, DEFAULT_ITEMS, dueCsv, itemDefs, itemsFor, standing, type ItemDef, type State } from "@/programs/part-135/rules";

const D = Object.fromEntries(DEFAULT_ITEMS.map((d) => [d.key, d])) as Record<string, ItemDef>;

describe("standing", () => {
  it("runs a 12-month check to the end of the month, then one grace month", () => {
    expect(standing(D["293b"]!, { date: "2026-01-15" }, "2026-06-01")).toMatchObject({ status: "current", due: "2027-01-31", graceEnds: "2027-02-28" });
    expect(standing(D["293b"]!, { date: "2026-01-15" }, "2027-01-31")).toMatchObject({ status: "soon", days: 0 });
    expect(standing(D["293b"]!, { date: "2026-01-15" }, "2027-02-10").status).toBe("grace");
    expect(standing(D["293b"]!, { date: "2026-01-15" }, "2027-02-28").status).toBe("grace");
    expect(standing(D["293b"]!, { date: "2026-01-15" }, "2027-03-01").status).toBe("overdue");
  });
  it("handles month ends, leap years and the turn of the year", () => {
    expect(standing(D["297"]!, { date: "2026-08-31" }, "2026-09-01")).toMatchObject({ due: "2027-02-28", graceEnds: "2027-03-31", status: "current" });
    expect(standing(D["299"]!, { date: "2027-02-10" }, "2027-03-01").due).toBe("2028-02-29");
    expect(standing(D.recurrent!, { date: "2026-12-14" }, "2026-12-14")).toMatchObject({ due: "2027-12-31", graceEnds: "2028-01-31", status: "current" });
  });
  it("uses the due-date override in place of the computed date", () => {
    expect(standing(D["293b"]!, { date: "2026-02-20", due: "2027-01-31" }, "2026-12-14")).toMatchObject({ due: "2027-01-31", status: "upcoming" });
  });
  it("treats an item with no interval as a fixed expiry date with no grace", () => {
    expect(standing(D.medical!, { date: "2027-01-03" }, "2026-12-14")).toMatchObject({ status: "soon", due: "2027-01-03", graceEnds: undefined });
    expect(standing(D.medical!, { date: "2027-02-01" }, "2026-12-14").status).toBe("upcoming");
    expect(standing(D.medical!, { date: "2026-12-13" }, "2026-12-14").status).toBe("overdue");
  });
  it("reports missing, not-applicable and impossible dates", () => {
    expect(standing(D.medical!, undefined, "2026-12-14").status).toBe("none");
    expect(standing(D["297"]!, { na: true, date: "2020-01-01" }, "2026-12-14").status).toBe("na");
    expect(standing(D["297"]!, { date: "2026-02-31" }, "2026-12-14").status).toBe("none");
  });
});

const STATE: State = {
  program: { orgId: "o", timeZone: "Pacific/Honolulu" },
  pilots: [
    { id: "p2", name: "Zed Young", seat: "SIC", entries: { "293a": { date: "2026-11-01" }, medical: { date: "2026-12-20" } } },
    { id: "p1", name: "Ana Reyes", seat: "PIC", entries: { "293b": { date: "2025-10-05" }, "297": { date: "2026-05-20" }, c1: { date: "2026-06-01" } } },
    { id: "p3", name: "Gone Pilot", seat: "PIC", entries: { medical: { date: "2020-01-01" } }, archivedOn: "2026-12-01" },
  ],
  items: [
    { id: "c1", name: '=HYPERLINK("x")', months: 24 },
    { id: "c2", name: "Retired item", months: 12, archivedOn: "2026-12-01" },
  ],
  tests: [],
  checks: [],
  questions: [],
  credits: [],
};

describe("board", () => {
  const b = board(STATE, "2026-12-14");
  it("lists operator items after the built-in ones and drops archived ones", () => {
    expect(itemDefs(STATE).map((d) => d.key)).toEqual(["293a", "293b", "297", "299", "recurrent", "medical", "c1"]);
  });
  it("hides pilot-in-command items for a second in command", () => {
    expect(itemsFor(STATE.pilots[0]!, itemDefs(STATE)).map((d) => d.key)).toEqual(["293a", "293b", "recurrent", "medical", "c1"]);
  });
  it("counts each status across active pilots only", () => {
    // Ana: 293b due 2026-10-31, grace to 2026-11-30 → overdue; 297 due 2026-11-30, grace to 2026-12-31 → grace; c1 current; 293a, 299, recurrent, medical not recorded.
    // Zed: 293a current; medical due in 6 days → soon; 293b, recurrent, c1 not recorded.
    expect(b.counts).toEqual({ overdue: 1, grace: 1, soon: 1, upcoming: 0, none: 7 });
    expect(b.worst).toEqual({ p1: "overdue", p2: "soon" });
  });
  it("orders the due list by date", () => {
    expect(b.due.map((r) => `${r.pilot.name}:${r.def.key}:${r.standing.due}`)).toEqual([
      "Ana Reyes:293b:2026-10-31",
      "Ana Reyes:297:2026-11-30",
      "Zed Young:medical:2026-12-20",
      "Zed Young:293a:2027-11-30",
      "Ana Reyes:c1:2028-06-30",
    ]);
  });
  it("exports the due list without letting a name run as a spreadsheet formula", () => {
    const csv = dueCsv(STATE, "2026-12-14").split("\r\n");
    expect(csv[0]).toBe("Pilot,Position,Item,Reference,Status,Due,Grace ends");
    expect(csv[1]).toBe('"Ana Reyes",PIC,"Competency check","§135.293(b)","Overdue",2026-10-31,2026-11-30');
    expect(csv[5]).toBe('"Ana Reyes",PIC,"\'=HYPERLINK(""x"")","","Current",2028-06-30,');
  });
});
