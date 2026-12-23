import type { ReactNode } from "react";
import { citeUrl } from "@/programs/regs";
import { STATUS_LABEL, type Status } from "@/programs/part-135/rules";

export type Tone = "ok" | "warn" | "danger" | "muted";
export const TONE: Record<Tone, string> = { ok: "border-ok text-ok", warn: "border-warn text-warn", danger: "border-danger text-danger", muted: "border-muted text-muted" };
const STATUS_TONE: Record<Status, Tone> = { failed: "danger", overdue: "danger", grace: "warn", soon: "warn", upcoming: "muted", current: "ok", none: "muted", na: "muted" };

export const Tag = ({ tone, children }: { tone: Tone; children: ReactNode }) => (
  <span className={`inline-block whitespace-nowrap border-2 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider ${TONE[tone]}`}>{children}</span>
);
export const Pill = ({ status }: { status: Status }) => <Tag tone={STATUS_TONE[status]}>{STATUS_LABEL[status]}</Tag>;

export const Label = ({ text, children }: { text: ReactNode; children: ReactNode }) => (
  <label className="block min-w-0">
    <span className="mb-1 block text-sm font-medium">{text}</span>
    {children}
  </label>
);

/** Shows that a row opens. Its `details` needs the `group` class. */
export const Opens = () => (
  <span aria-hidden className="mr-2 inline-block text-[10px] group-open:rotate-90">
    ▶
  </span>
);

/** A citation linked to its text. The page address is withheld, since a pilot's page address is private. */
export function Cite({ children }: { children: string }) {
  const url = citeUrl(children);
  if (!url) return <>{children}</>;
  return (
    <a href={url} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

/** Text with every citation such as §135.293(a) in it linked. */
export const Cited = ({ text }: { text: string }) => (
  <>
    {text.split(/(§\d+\.\d+(?:\([a-z0-9]+\))*)/i).map((part, i) => (i % 2 ? <Cite key={i}>{part}</Cite> : part))}
  </>
);
