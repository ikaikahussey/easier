/** Where the visitor is in the start-first journey. Account creation is always the last step. */
export function StartSteps({ current, priced }: { current: 1 | 2 | 3; priced: boolean }) {
  const steps = ["Your answers", priced ? "Your price" : "Review", "Create your account"];
  return (
    <ol className="no-print mb-6 flex flex-wrap gap-x-6 gap-y-1 text-sm" aria-label="Steps">
      {steps.map((s, i) => (
        <li key={s} className={i + 1 === current ? "font-bold" : "text-muted"} aria-current={i + 1 === current ? "step" : undefined}>
          {i + 1}. {s}
        </li>
      ))}
    </ol>
  );
}
