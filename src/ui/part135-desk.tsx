import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { p135Action } from "@/app/p135/actions";
import { NotFoundError, type Actor } from "@/core/services/context";
import { isTrial } from "@/core/services/trials";
import { todayIn } from "@/programs/part-120/rules";
import { activePilots, board, itemDefs, itemsFor, LIMITS, SEATS, STATUS_LABEL, type ItemDef, type Pilot, type Standing, type State, type Status, type WithId } from "@/programs/part-135/rules";
import { getDesk, recentLog, type DeskUser } from "@/programs/part-135/service";
import { CompanyDetailsPanel } from "./company-details";
import { Button, buttonClass, Card, inputClass, Notice, PageTitle, Shell } from "./components";
import { TimeZoneField } from "./part120-desk";
import { TrialBanner } from "./save-trial";

type Tone = "ok" | "warn" | "danger" | "muted";
const TONE: Record<Tone, string> = { ok: "border-ok text-ok", warn: "border-warn text-warn", danger: "border-danger text-danger", muted: "border-muted text-muted" };
const STATUS_TONE: Record<Status, Tone> = { overdue: "danger", grace: "warn", soon: "warn", upcoming: "muted", current: "ok", none: "muted", na: "muted" };
const Pill = ({ status }: { status: Status }) => (
  <span className={`inline-block whitespace-nowrap border-2 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider ${TONE[STATUS_TONE[status]]}`}>{STATUS_LABEL[status]}</span>
);

const Label = ({ text, children }: { text: string; children: ReactNode }) => (
  <label className="block min-w-0">
    <span className="mb-1 block text-sm font-medium">{text}</span>
    {children}
  </label>
);

const dueText = (st: Standing) => (st.due ? (st.status === "grace" ? `Grace ends ${st.graceEnds}` : `Due ${st.due}`) : "");
const interval = (d: ItemDef) => (d.months > 0 ? `Every ${d.months} calendar months${d.grace ? ", with a grace month" : ""}` : "Fixed expiry date");
const LOG_LABEL: Record<string, string> = {
  enrolled: "Tracking started",
  trial_records_saved: "Trial records saved",
  pilot_added: "Pilot added",
  seat_changed: "Position changed",
  pilot_archived: "Pilot archived",
  pilot_restored: "Pilot restored",
  entry_recorded: "Item recorded",
  item_added: "Tracked item added",
  item_archived: "Tracked item archived",
};

/** The desk, for a member of the operator (`user` is the signed-in actor) or for a visitor with a trial, who can do everything but export. */
export async function Part135Desk({ user, actor, orgId, base, query }: { user: DeskUser; actor?: Actor; orgId: string; base: string; query: { error?: string; open?: string } }) {
  const trial = isTrial(user);
  const { error, open } = query;
  const desk = await getDesk(user, orgId).catch((e) => {
    if (e instanceof NotFoundError) notFound();
    throw e;
  });

  /** A form that posts one operation back to this page. */
  const Op = ({ op, id, pilot, hidden, className, children }: { op: string; id?: string; pilot?: string; hidden?: Record<string, string>; className?: string; children: ReactNode }) => (
    <form action={p135Action} className={className ?? "flex flex-wrap items-end gap-3"}>
      <input type="hidden" name="orgId" value={orgId} />
      <input type="hidden" name="op" value={op} />
      {id && <input type="hidden" name="id" value={id} />}
      {pilot && <input type="hidden" name="pilot" value={pilot} />}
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
        <PageTitle kicker={desk.orgName}>Part 135 Currency Desk</PageTitle>
        <Card title="Start tracking">
          <p className="mb-4 max-w-2xl text-sm text-muted">
            For operators under 14 CFR part 135. Record when each pilot completed a check, training or medical, and the desk shows what is overdue, in its grace month, or due next. The desk is
            a tracking aid: your approved training program and operations specifications govern, and your own director of operations or chief pilot remains responsible for crew currency.
          </p>
          <Op op="enroll">
            <TimeZoneField text="Time zone for dates *" />
            <Button type="submit">Start tracking</Button>
          </Op>
        </Card>
      </Shell>
    );
  }

  const s: State = desk.state;
  const today = todayIn(s.program.timeZone, new Date());
  const b = board(s, today);
  const defs = itemDefs(s);
  const pilots = activePilots(s);
  const archived = s.pilots.filter((p) => p.archivedOn);
  const log = await recentLog(user, orgId);

  const TILES: [keyof typeof b.counts, string, Tone][] = [
    ["overdue", "Overdue", "danger"],
    ["grace", "In grace month", "warn"],
    ["soon", `Due in ${LIMITS.soonDays} days`, "warn"],
    ["upcoming", `Due in ${LIMITS.soonDays + 1} to ${LIMITS.upcomingDays} days`, "muted"],
    ["none", "Not recorded", "muted"],
  ];

  function PilotFile({ p }: { p: WithId<Pilot> }) {
    return (
      <details className="border-t border-line py-3 first:border-t-0" open={open === p.id}>
        <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-3">
          <span>
            <b>{p.name}</b>
            <span className="block text-sm text-muted">{SEATS[p.seat]}</span>
          </span>
          <Pill status={b.worst[p.id] ?? "na"} />
        </summary>
        <div className="mt-3 space-y-4 text-sm">
          {itemsFor(p, defs).map((d) => {
            const e = p.entries[d.key];
            const st = b.rows.find((r) => r.pilot.id === p.id && r.def.key === d.key)!.standing;
            return (
              <div key={d.key} className="border-t border-line pt-3">
                <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
                  <span>
                    <b>{d.name}</b> <span className="text-muted">{d.cite ?? "Your own item"}</span>
                  </span>
                  <span className="flex items-baseline gap-2">
                    <span className="tabular-nums text-muted">{dueText(st)}</span>
                    <Pill status={st.status} />
                  </span>
                </div>
                <Op op="entry" id={p.id} pilot={p.id} hidden={{ item: d.key }}>
                  <Label text={d.months > 0 ? "Date completed" : "Expires on"}>
                    <input type="date" name="date" defaultValue={e?.date} max={d.months > 0 ? today : undefined} className={inputClass} />
                  </Label>
                  {d.months > 0 && (
                    <Label text="Due-date override">
                      <input type="date" name="due" defaultValue={e?.due} className={inputClass} />
                    </Label>
                  )}
                  <label className="flex items-center gap-2 pb-2">
                    <input type="checkbox" name="na" defaultChecked={e?.na} /> Not applicable
                  </label>
                  <Button type="submit" variant="quiet">
                    Save {d.name.toLowerCase()}
                  </Button>
                </Op>
              </div>
            );
          })}
          <div className="flex flex-wrap gap-3 border-t border-line pt-3">
            <Op op="seat" id={p.id} pilot={p.id} hidden={{ seat: p.seat === "PIC" ? "SIC" : "PIC" }}>
              <Button type="submit" variant="quiet">
                Change to {SEATS[p.seat === "PIC" ? "SIC" : "PIC"].toLowerCase()}
              </Button>
            </Op>
            <Op op="archive_pilot" id={p.id}>
              <Button type="submit" variant="quiet">
                Archive {p.name}
              </Button>
            </Op>
          </div>
        </div>
      </details>
    );
  }

  return (
    <Shell actor={actor}>
      <Notice error={error} />
      {trial && <TrialBanner program="part-135" company={desk.company} action={p135Action} />}
      <PageTitle kicker={`${desk.orgName} · as of ${today}`}>Part 135 Currency Desk</PageTitle>
      <CompanyDetailsPanel details={desk.companyDetails} orgId={orgId} action={p135Action} />

      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-5">
        {TILES.map(([k, label, tone]) => (
          <div key={k} className={`panel p-3 ${b.counts[k] > 0 ? TONE[tone].split(" ")[1] : ""}`}>
            <p className="display text-3xl tabular-nums">{b.counts[k]}</p>
            <p className="text-sm">{label}</p>
          </div>
        ))}
      </div>

      <Card title="Due next" aside={b.due.length > 0 && (trial ? "Save the desk to download due-list.csv" : <a href={`${base}/due-list.csv`}>due-list.csv</a>)}>
        {b.due.length === 0 ? (
          <p className="text-sm text-muted">Nothing with a due date yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-muted">
                  <th className="py-2 pr-4 font-medium">Pilot</th>
                  <th className="py-2 pr-4 font-medium">Item</th>
                  <th className="py-2 pr-4 font-medium">Due</th>
                  <th className="py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {b.due.slice(0, 15).map((r) => (
                  <tr key={`${r.pilot.id}:${r.def.key}`} className="border-t border-line align-top">
                    <td className="py-2 pr-4">
                      <Link href={`${base}?open=${r.pilot.id}`}>{r.pilot.name}</Link>
                    </td>
                    <td className="py-2 pr-4">{r.def.name}</td>
                    <td className="py-2 pr-4 tabular-nums">{r.standing.status === "grace" ? `${r.standing.due}, grace to ${r.standing.graceEnds}` : r.standing.due}</td>
                    <td className="py-2">
                      <Pill status={r.standing.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {b.due.length > 15 && <p className="mt-2 text-sm text-muted">Showing the first 15 of {b.due.length}. {trial ? "The saved desk exports them all." : "The CSV has them all."}</p>}
          </div>
        )}
      </Card>

      <Card title="Pilots">
        {pilots.length === 0 && <p className="mb-4 text-sm text-muted">No pilots yet. Add one below.</p>}
        {pilots.map((p) => (
          <PilotFile key={p.id} p={p} />
        ))}
        <Op op="add_pilot" className="mt-4 flex flex-wrap items-end gap-3 border-t border-line pt-4">
          <Label text="Pilot name *">
            <input name="name" required maxLength={80} autoComplete="off" className={inputClass} />
          </Label>
          <Label text="Position *">
            <select name="seat" required className={inputClass}>
              {Object.entries(SEATS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </Label>
          <Button type="submit">Add pilot</Button>
        </Op>
        <p className="mt-3 max-w-[80ch] text-sm text-muted">
          To clear an item, save it with the date empty. A check completed early or in its grace month normally keeps the original due month: enter the last day of that month as the due-date
          override.
        </p>
      </Card>

      <Card title="Tracked items">
        <table className="mb-4 w-full text-sm">
          <tbody>
            {defs.map((d) => (
              <tr key={d.key} className="border-t border-line align-top first:border-t-0">
                <th className="py-2 pr-4 text-left font-medium">
                  {d.name}
                  <span className="block font-normal text-muted">
                    {d.cite ?? "Your own item"}
                    {d.picOnly && " · pilots in command"}
                  </span>
                </th>
                <td className="py-2 pr-4">{interval(d)}</td>
                <td className="py-2 text-right">
                  {d.custom && (
                    <Op op="archive_item" id={d.key} className="inline">
                      <button type="submit" className={buttonClass("quiet")}>
                        Stop tracking {d.name}
                      </button>
                    </Op>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <Op op="add_item">
          <Label text="Item name *">
            <input name="name" required maxLength={60} autoComplete="off" placeholder="Hazmat training" className={inputClass} />
          </Label>
          <Label text="Repeats every (calendar months) *">
            <input name="months" type="number" required min={0} max={LIMITS.maxMonths} defaultValue={24} inputMode="numeric" className={inputClass} />
          </Label>
          <Button type="submit" variant="quiet">
            Add item
          </Button>
        </Op>
        <p className="mt-3 text-sm text-muted">Enter 0 months for an item with a fixed expiry date.</p>
      </Card>

      {archived.length > 0 && (
        <Card title="Archived pilots">
          {archived.map((p) => (
            <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-line py-2 text-sm first:border-t-0">
              <span>
                {p.name} <span className="text-muted">archived {p.archivedOn}</span>
              </span>
              <Op op="restore_pilot" id={p.id} pilot={p.id}>
                <Button type="submit" variant="quiet">
                  Restore {p.name}
                </Button>
              </Op>
            </div>
          ))}
        </Card>
      )}

      <Card title="How dates are worked out">
        <ul className="max-w-[80ch] list-disc space-y-2 pl-6 text-sm">
          <li>A due date runs to the last day of the calendar month, counted from the month the item was completed.</li>
          <li>Checks and recurrent training show one grace month after the due month (14 CFR 135.301(a) and 135.323(b)).</li>
          <li>A medical certificate&apos;s duration depends on its class, the pilot&apos;s age and the operation, so you enter its expiry date.</li>
          <li>
            The desk is a tracking aid. It does not replace your approved training program, operations specifications or FAA guidance. Confirm each interval against your own program before
            relying on a date.
          </li>
        </ul>
      </Card>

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
