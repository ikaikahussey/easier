import { inflateRawSync } from "node:zlib";

/** One certificate holder on the FAA's list of Part 135 operators. */
export interface AirOperator {
  name: string;
  /** The four-character certificate designator. */
  certificate: string;
  /** The 14 CFR parts it is certificated under, as listed: "135" or "121/135". */
  parts: string;
  /** The FAA certificate-holding district office. */
  office: string;
  /** Aircraft types with counts, most common first. */
  aircraft: string;
}

/** The FAA's public list, with the date it was published. */
export interface AirOperatorList {
  asOf?: string;
  operators: AirOperator[];
}

export interface AirOperatorSource {
  /** Undefined when the list cannot be read. Nothing about the visitor is sent: the whole list is fetched. */
  list(): Promise<AirOperatorList | undefined>;
}

// ── Reading the workbook ─────────────────────────────────────────────────────

const MAX_PART_BYTES = 64 * 1024 * 1024;

/** One file out of a zip archive, located through the central directory. */
function unzip(zip: Buffer, name: string): string {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) throw new Error("Not a workbook");
  let at = zip.readUInt32LE(end + 16);
  for (let n = zip.readUInt16LE(end + 10); n > 0; n--) {
    const nameLength = zip.readUInt16LE(at + 28);
    if (zip.toString("utf8", at + 46, at + 46 + nameLength) === name) {
      const local = zip.readUInt32LE(at + 42);
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      const body = zip.subarray(start, start + zip.readUInt32LE(at + 20));
      return (zip.readUInt16LE(at + 10) === 0 ? body : inflateRawSync(body, { maxOutputLength: MAX_PART_BYTES })).toString("utf8");
    }
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  throw new Error(`The workbook has no ${name}`);
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (s: string) =>
  s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) => (hex ? String.fromCodePoint(parseInt(hex, 16)) : dec ? String.fromCodePoint(Number(dec)) : (ENTITIES[name] ?? all)));
const textIn = (xml: string) => decode([...xml.matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map((m) => m[1]).join(""));

/** The first sheet's rows, each keyed by column letter. */
function sheetRows(workbook: Buffer): Record<string, string>[] {
  const shared = [...unzip(workbook, "xl/sharedStrings.xml").matchAll(/<si\s*\/>|<si>([\s\S]*?)<\/si>/g)].map((m) => textIn(m[1] ?? ""));
  return [...unzip(workbook, "xl/worksheets/sheet1.xml").matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)].map((row) => {
    const cells: Record<string, string> = {};
    for (const [, attributes, body] of row[1]!.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const column = /\br="([A-Z]+)/.exec(attributes!)?.[1];
      const value = /<v>([^<]*)<\/v>/.exec(body ?? "")?.[1];
      if (column) cells[column] = (/\bt="s"/.test(attributes!) ? (shared[Number(value)] ?? "") : value === undefined ? textIn(body ?? "") : decode(value)).trim();
    }
    return cells;
  });
}

const AIRCRAFT_TYPES = 12;

/** The list has one row per aircraft; this gives one entry per certificate. */
export function parseAirOperators(workbook: Buffer): AirOperator[] {
  const [head, ...rows] = sheetRows(workbook);
  const column = (label: string) => Object.entries(head ?? {}).find(([, v]) => v.toLowerCase() === label.toLowerCase())?.[0] ?? fail(label);
  const fail = (label: string): never => {
    throw new Error(`The FAA operator list has no "${label}" column`);
  };
  const [parts, office, certificate, name, model] = [column("CFR"), column("CHDO"), column("DSGN"), column("Name"), column("Aircraft M/M/S")];
  const found = new Map<string, { operator: Omit<AirOperator, "aircraft">; models: Map<string, number> }>();
  for (const r of rows) {
    if (!r[certificate] || !r[name]) continue;
    const entry = found.get(r[certificate]) ?? { operator: { name: r[name], certificate: r[certificate], parts: r[parts] ?? "", office: r[office] ?? "" }, models: new Map() };
    found.set(r[certificate], entry);
    if (r[model]) entry.models.set(r[model], (entry.models.get(r[model]) ?? 0) + 1);
  }
  return [...found.values()].map(({ operator, models }) => {
    const sorted = [...models].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const more = sorted.length - AIRCRAFT_TYPES;
    const shown = sorted.slice(0, AIRCRAFT_TYPES).map(([m, n]) => `${n} ${m}`);
    return { ...operator, aircraft: [...shown, ...(more > 0 ? [`${more} more types`] : [])].join(", ") };
  });
}

// ── Matching a name ──────────────────────────────────────────────────────────

const SUFFIX = new Set(["inc", "incorporated", "llc", "lc", "corp", "corporation", "co", "company", "ltd", "limited", "lp", "the"]);

/** The words of a company name that identify it: no case, punctuation, or legal suffix. */
function words(name: string): string[] {
  const all = name.toLowerCase().replace(/&/g, " and ").replace(/[.'’]/g, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const kept = all.filter((w) => !SUFFIX.has(w));
  return kept.length ? kept : all;
}

export const sameCompany = (a: string, b: string) => words(a).join(" ") === words(b).join(" ");

const SIMILAR = 5;

/** `match` only when exactly one certificate has the name; otherwise the closest names, for the user to choose from. */
export function findOperator(operators: AirOperator[], name: string): { match?: AirOperator; similar: AirOperator[] } {
  const same = operators.filter((o) => sameCompany(o.name, name));
  if (same.length === 1) return { match: same[0], similar: [] };
  if (same.length) return { similar: same.slice(0, SIMILAR) };
  const wanted = new Set(words(name));
  const similar = operators
    .map((operator) => {
      const has = new Set(words(operator.name));
      const shared = [...wanted].filter((w) => has.has(w)).length;
      return { operator, score: shared / (wanted.size + has.size - shared) };
    })
    .filter((s) => s.score >= 0.5)
    .sort((a, b) => b.score - a.score || a.operator.name.localeCompare(b.operator.name))
    .slice(0, SIMILAR);
  return { similar: similar.map((s) => s.operator) };
}

// ── Fetching ─────────────────────────────────────────────────────────────────

const LIST_URL = "https://www.faa.gov/about/officeorg/headquartersoffices/avs/faa-certificated-aircraft-operators-legal-part-135-holders.xlsx";
const FRESH_MS = 24 * 3600_000;
const RETRY_MS = 5 * 60_000;

/** The FAA's list of Part 135 operators, published weekly. Kept in memory for a day; a failed refresh keeps the last copy. */
export function faaAirOperators(fetchImpl: typeof fetch = fetch, clock: () => number = Date.now): AirOperatorSource {
  let last: AirOperatorList | undefined;
  let next = 0;
  let pending: Promise<void> | undefined;
  const refresh = async () => {
    try {
      const res = await fetchImpl(LIST_URL, { signal: AbortSignal.timeout(6000), cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const modified = Date.parse(res.headers.get("last-modified") ?? "");
      last = { operators: parseAirOperators(Buffer.from(await res.arrayBuffer())), asOf: Number.isNaN(modified) ? undefined : new Date(modified).toISOString().slice(0, 10) };
      next = clock() + FRESH_MS;
    } catch (err) {
      console.error("[air-operators] could not read the FAA list:", err);
      next = clock() + RETRY_MS;
    }
  };
  return {
    async list() {
      if (clock() >= next) await (pending ??= refresh().finally(() => (pending = undefined)));
      return last;
    },
  };
}
