import Link from "next/link";
import type { ReactNode } from "react";
import type { TakerTest, TakerView } from "@/programs/desks/rules";
import { TEST_STATUS } from "@/programs/desks/types";
import { Button, buttonClass, Card, Notice, PageTitle } from "./components";
import { DeskPill, dueText } from "./desk-parts";
import { Tag } from "./part135-parts";

export type TakerQuery = { error?: string; test?: string };

interface Props {
  /** Only what `takerView` allows: this person's own tests, and no answer to a test still waiting. */
  view: TakerView;
  /** This page's own address. */
  here: string;
  /** Where the test form posts. */
  action: (fd: FormData) => Promise<void>;
  /** Fields that say which link or desk the form belongs to. */
  hidden: Record<string, string>;
  query: TakerQuery;
  /** Shown on the organization's own device, where the page is reached from the desk. */
  back?: { href: string; text: string };
}

const RESULT_TONE = { submitted: "ok", certified: "ok", failed: "danger", assigned: "muted", withdrawn: "muted" } as const;

/**
 * A test-taker's page: the tests waiting for them, the form for one test, and their results.
 * It is a server-rendered page of plain forms. Nothing on it is computed in the browser, and the
 * answers to a waiting test are not in the page at all: the score is worked out on the server
 * after the one submission.
 */
export function TakerPage({ view, here, action, hidden, query, back }: Props) {
  const backLink = back && (
    <p className="no-print mb-4 text-sm">
      <Link href={back.href}>{back.text}</Link>
    </p>
  );
  const taking = view.tests.find((t) => t.id === query.test && t.status === "assigned" && t.questions);
  if (taking)
    return (
      <>
        <Notice error={query.error} />
        {backLink ?? (
          <p className="no-print mb-4 text-sm">
            <Link href={here}>Back to your page</Link>
          </p>
        )}
        <PageTitle kicker={`${view.orgName} · ${view.name}`}>{taking.courseName} test</PageTitle>
        <p className="mb-6 max-w-[72ch] text-sm">
          {taking.count} questions. You need {taking.passMark}% to pass. You can submit once, and nothing is saved until you do. Afterward you will see the questions you missed, with the right
          answers. {view.orgName} then certifies your training.
        </p>
        <form action={action} className="space-y-6">
          {Object.entries({ ...hidden, id: taking.id }).map(([k, v]) => (
            <input key={k} type="hidden" name={k} value={v} />
          ))}
          {taking.questions!.map((q, i) => (
            <fieldset key={i} className="panel p-4">
              <legend className="sr-only">Question {i + 1}</legend>
              <p className="mb-1 text-sm text-muted">
                {i + 1} of {taking.count}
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
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="statement" required className="mt-1" />{" "}
            <span>
              I am {view.name}, and I answered these questions myself.
            </span>
          </label>
          <Button type="submit">Submit test</Button>
        </form>
      </>
    );

  const waiting = view.tests.filter((t) => t.status === "assigned");
  const results = view.tests.filter((t) => t.status !== "assigned").sort((a, b) => (b.submittedOn ?? "").localeCompare(a.submittedOn ?? ""));
  return (
    <>
      <Notice error={query.error} />
      {backLink}
      <PageTitle kicker={`${view.orgName} · ${view.deskName}`}>{view.name}</PageTitle>

      <Card title="Tests waiting for you">
        {waiting.length === 0 ? (
          <p className="text-sm text-muted">No test is waiting. {view.orgName} assigns each test, and it appears here.</p>
        ) : (
          <ul className="text-sm">
            {waiting.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-line py-3 first:border-t-0">
                <span>
                  <b>{t.courseName}</b>
                  <span className="block text-muted">
                    {t.count} questions · {t.passMark}% to pass · assigned {t.assignedOn}
                  </span>
                </span>
                <Link href={back ? `${here.split("?")[0]}?take=${t.id}` : `${here}?test=${t.id}`} className={buttonClass("primary")}>
                  Start the test: {t.courseName}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="Your training">
        <ul className="text-sm">
          {view.training.map((t) => (
            <li key={t.course} className="flex flex-wrap items-baseline justify-between gap-3 border-t border-line py-2 first:border-t-0">
              <span>
                <b>{t.name}</b>
                {t.standing.last && <span className="block text-muted">Last completed {t.standing.last.date}</span>}
              </span>
              <span className="flex items-baseline gap-2">
                <span className="tabular-nums text-muted">{dueText(t.standing)}</span>
                <DeskPill status={t.standing.status} />
              </span>
            </li>
          ))}
        </ul>
      </Card>

      {results.length > 0 && (
        <Card title="Your results">
          {results.map((t) => (
            <Result key={t.id} t={t} />
          ))}
        </Card>
      )}

      <Card title="About this page">
        <ul className="max-w-[80ch] list-disc space-y-1 pl-6 text-sm">
          <li>It shows only your own tests and training. Nobody else&apos;s, and none of {view.orgName}&apos;s other records.</li>
          <li>Your answers and score go to {view.orgName}, which keeps them as its training record. They are stored encrypted with its own key, and easier.company staff cannot read them.</li>
          <li>Anyone with this page&apos;s address can open it, so do not share or forward it. It stops working after 30 days, or sooner if {view.orgName} replaces it.</li>
          <li>The page uses no tracking, advertising or outside services.</li>
        </ul>
      </Card>
    </>
  );
}

const Line = ({ label, children }: { label: string; children: ReactNode }) => (
  <p>
    <span className="text-muted">{label}:</span> {children}
  </p>
);

function Result({ t }: { t: TakerTest }) {
  return (
    <details className="group border-t border-line py-3 text-sm first:border-t-0">
      <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-3">
        <span>
          <b>{t.courseName}</b>
          <span className="block text-muted">
            Submitted {t.submittedOn} · {t.score}% (pass mark {t.passMark}%)
          </span>
        </span>
        <Tag tone={RESULT_TONE[t.status]}>{TEST_STATUS[t.status]}</Tag>
      </summary>
      <div className="mt-3 space-y-3">
        {t.status === "submitted" && <p>You passed the written test. It counts once the person responsible for your training certifies it.</p>}
        {t.status === "certified" && <p>Certified on {t.completedOn}.</p>}
        {t.status === "failed" && <p>This was below the pass mark. Go over the questions below, and ask for another test.</p>}
        {t.missed?.length ? (
          t.missed.map((m, i) => (
            <div key={i} className="panel space-y-1 p-3">
              <p className="font-bold">{m.text}</p>
              <Line label="You answered">{m.given}</Line>
              <Line label="Correct answer">{m.correct}</Line>
              {m.why && (
                <p>
                  {m.why}
                  {m.cite && <span className="text-muted"> ({m.cite})</span>}
                </p>
              )}
            </div>
          ))
        ) : (
          <p>You answered every question correctly.</p>
        )}
      </div>
    </details>
  );
}
