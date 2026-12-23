import type { ComponentType, ReactNode } from "react";
import { STARTER } from "@/programs/part-135/questions";
import type { WithId } from "@/programs/part-135/rules";
import { SUBJECTS, type Question, type Subject } from "@/programs/part-135/testing";
import { Button, buttonClass, Card, inputClass } from "./components";
import { Cite, Label } from "./part135-parts";

type OpForm = ComponentType<{ op: string; id?: string; className?: string; children: ReactNode }>;
const KEYS = Object.keys(SUBJECTS) as Subject[];

/** The operator's own test questions beside the starter bank, by subject of 135.293(a). */
export function QuestionBank({ questions, Op }: { questions: WithId<Question>[]; Op: OpForm }) {
  return (
    <Card title="Knowledge test questions">
      <p className="mb-4 max-w-[80ch] text-sm">
        Each written test draws on the starter questions and yours, by subject. Subjects 1, 2 and 3 cover your own manual, operations specifications, aircraft and loading, so the starter questions
        cannot cover them alone. Add your own, or have the check pilot cover them orally.
      </p>
      <p className="mb-4 max-w-[80ch] text-sm">
        <b>The starter questions have not been reviewed by a check pilot.</b> Have yours read them before relying on a test.
      </p>
      <div className="overflow-x-auto">
        <table className="mb-4 w-full text-sm">
          <thead>
            <tr className="text-left text-muted">
              <th className="py-2 pr-4 font-medium">Subject</th>
              <th className="py-2 pr-4 text-right font-medium">Starter</th>
              <th className="py-2 text-right font-medium">Yours</th>
            </tr>
          </thead>
          <tbody>
            {KEYS.map((k) => (
              <tr key={k} className="border-t border-line align-top">
                <td className="py-2 pr-4">
                  {k}. {SUBJECTS[k].name}
                  <span className="block text-muted">
                    <Cite>{SUBJECTS[k].cite}</Cite>
                  </span>
                </td>
                <td className="py-2 pr-4 text-right tabular-nums">{STARTER.filter((q) => q.subject === k).length}</td>
                <td className="py-2 text-right tabular-nums">{questions.filter((q) => q.subject === k).length}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <details className="border-t border-line py-3 text-sm">
        <summary className="cursor-pointer font-bold">Read the starter questions and answers</summary>
        <ol className="mt-3 space-y-3">
          {STARTER.map((q) => (
            <li key={q.id}>
              <b>{q.text}</b>
              <span className="block">
                {q.choices[0]}. {q.why} {q.cite && <Cite>{q.cite}</Cite>}
              </span>
              <span className="block text-muted">Wrong answers: {q.choices.slice(1).join(" · ")}</span>
            </li>
          ))}
        </ol>
      </details>
      {questions.length > 0 && (
        <details className="border-t border-line py-3 text-sm">
          <summary className="cursor-pointer font-bold">Your questions ({questions.length})</summary>
          <ul className="mt-3 space-y-3">
            {questions.map((q) => (
              <li key={q.id} className="flex flex-wrap items-start justify-between gap-3">
                <span className="min-w-0 flex-1">
                  <b>{q.text}</b>
                  <span className="block">
                    {q.choices[0]}. {q.why}
                  </span>
                  <span className="block text-muted">
                    {SUBJECTS[q.subject].name}. Wrong answers: {q.choices.slice(1).join(" · ")}
                  </span>
                </span>
                <Op op="archive_question" id={q.id} className="inline">
                  <button type="submit" className={buttonClass("quiet")}>
                    Remove
                  </button>
                </Op>
              </li>
            ))}
          </ul>
        </details>
      )}
      <details className="border-t border-line py-3 text-sm">
        <summary className="cursor-pointer font-bold">Add a question</summary>
        <Op op="add_question" className="mt-3 grid gap-3 sm:grid-cols-2">
          <Label text="Subject *">
            <select name="subject" required defaultValue="" className={inputClass}>
              <option value="" disabled>
                Choose…
              </option>
              {KEYS.map((k) => (
                <option key={k} value={k}>
                  {k}. {SUBJECTS[k].name}
                </option>
              ))}
            </select>
          </Label>
          <Label text="Question *">
            <input name="text" required maxLength={500} autoComplete="off" className={inputClass} />
          </Label>
          <Label text="Correct answer *">
            <input name="correct" required maxLength={300} autoComplete="off" className={inputClass} />
          </Label>
          <Label text="Wrong answer *">
            <input name="wrong1" required maxLength={300} autoComplete="off" className={inputClass} />
          </Label>
          <Label text="Second wrong answer">
            <input name="wrong2" maxLength={300} autoComplete="off" className={inputClass} />
          </Label>
          <Label text="Third wrong answer">
            <input name="wrong3" maxLength={300} autoComplete="off" className={inputClass} />
          </Label>
          <Label text="Explanation, or where to find it">
            <input name="why" maxLength={500} autoComplete="off" placeholder="Operations manual, section 4.2" className={inputClass} />
          </Label>
          <div className="self-end">
            <Button type="submit" variant="quiet">
              Add question
            </Button>
          </div>
        </Op>
      </details>
    </Card>
  );
}
