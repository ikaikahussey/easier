import { STATUS_LABEL, type Standing, type Status } from "@/programs/desks/rules";
import { Tag, type Tone } from "./part135-parts";

const STATUS_TONE: Record<Status, Tone> = { overdue: "danger", soon: "warn", upcoming: "muted", current: "ok", none: "muted", done: "ok", na: "muted" };

export const DeskPill = ({ status }: { status: Status }) => <Tag tone={STATUS_TONE[status]}>{STATUS_LABEL[status]}</Tag>;

export const dueText = (st: Standing) => (st.due ? `Due ${st.due}` : "");

/**
 * A citation, linked to its text when the definition gives an address. Opened without a referrer,
 * since the page it is on may be a private one.
 */
export function RuleLink({ cite, url }: { cite: string; url?: string }) {
  if (!url) return <>{cite}</>;
  return (
    <a href={url} target="_blank" rel="noopener noreferrer">
      {cite}
    </a>
  );
}

/** Whether the cited text was read when the desk was written, said plainly beside each rule. */
export const Checked = ({ checked }: { checked: boolean }) => <span className="text-muted">{checked ? "Rule read December 2026" : "Not checked at its source"}</span>;

export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** A "who" phrase with its first letter in lower case, for use inside a sentence. Each begins with an article, so no name is touched. */
export const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
