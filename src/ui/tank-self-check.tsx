"use client";

import { useActionState, useEffect, useRef } from "react";
import { checkFuelTanksAction, type TankCheckState } from "@/app/actions";
import { ANSWERS, QUESTIONS, type Answer, type Question } from "@/programs/fuel-tanks/self-check";
import { Button, buttonClass, Card, Notice } from "./components";

function Followups({ title, items }: { title: string; items: Question[] }) {
  if (!items.length) return null;
  return (
    <div className="mt-5">
      <h3 className="text-lg">{title}</h3>
      <ul className="divide-y divide-line">
        {items.map((q) => (
          <li key={q.id} className="py-3 text-sm">
            <p className="font-bold">{q.ask}</p>
            <p className="mt-1">
              {q.rule} <span className="text-muted">({q.cite})</span>
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Ten questions answered on the page. Works without JavaScript; nothing entered is stored. */
export function TankSelfCheck() {
  const [state, action, pending] = useActionState<TankCheckState, FormData>(checkFuelTanksAction, {});
  const { result, answers = {} } = state;
  const shown = useRef<HTMLDivElement>(null);
  // The result lands below a long form: bring it into view.
  useEffect(() => {
    if (result) shown.current?.scrollIntoView({ block: "start" });
  }, [result]);
  return (
    <>
      <Card title="Free self-check" aside={`${QUESTIONS.length} questions`}>
        <p className="mb-4 max-w-[72ch] text-sm">Answer for one site. We show you the result and do not store your answers.</p>
        <Notice error={state.error} />
        {/* The key redraws the form with the submitted answers, which a completed action would otherwise clear. */}
        <form action={action} key={JSON.stringify(answers)}>
          {QUESTIONS.map((q, i) => (
            <fieldset key={q.id} className="border-b border-line py-3">
              <legend className="float-left mb-2 w-full text-[15px] font-bold">
                {i + 1}. {q.ask}
              </legend>
              <div className="clear-both flex flex-wrap gap-x-6 gap-y-1 text-sm">
                {(Object.keys(ANSWERS) as Answer[])
                  .filter((a) => a !== "na" || q.mayNotApply)
                  .map((a) => (
                    <label key={a} className="flex cursor-pointer items-center gap-2 py-1.5">
                      <input type="radio" name={q.id} value={a} required defaultChecked={answers[q.id] === a} /> {ANSWERS[a]}
                    </label>
                  ))}
              </div>
            </fieldset>
          ))}
          <Button type="submit" disabled={pending} className="mt-5">
            {pending ? "Checking…" : "Show my result"}
          </Button>
        </form>
      </Card>
      {result && (
        <div role="status" ref={shown} className="scroll-mt-6">
          <Card title="Your result">
            <p className="text-2xl font-bold">
              {result.inPlace} of {result.applies} in place
            </p>
            {!result.gaps.length && !result.unsure.length && <p className="mt-2 text-sm">Your answers show no gaps in the items we asked about.</p>}
            <Followups title="Needs attention" items={result.gaps} />
            <Followups title="Find out" items={result.unsure} />
            <p className="mt-4 max-w-[72ch] text-sm text-muted">
              This covers ten common federal items, from your answers alone. It is not an inspection or legal advice. Your state may require more, so confirm with your state tank program.
            </p>
            <p className="mt-4">
              <a href="#contact" className={buttonClass("primary")}>
                Would you hand this off?
              </a>
            </p>
          </Card>
        </div>
      )}
    </>
  );
}
