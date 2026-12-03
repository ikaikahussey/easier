/**
 * Pure helpers for Easier Comms: addresses, segment counting, template rendering, prices.
 * No imports, so the rules can be read and tested on their own.
 */

export type Channel = "sms" | "email";

/** Millionths of a dollar. Email is $0.60 per 1,000; US texting is $0.015 per segment; Pay is 0.1% per charge. */
export const PRICE_MICROS = { email: 600, smsSegment: 15_000 } as const;
export const payFeeMicros = (amountCents: number) => amountCents * 10;
export const microsToCents = (micros: number) => Math.ceil(micros / 10_000);
export const formatMicros = (micros: number) => `$${(micros / 1_000_000).toFixed(micros % 10_000 === 0 ? 2 : 4)}`;

/** US numbers only: returns +1XXXXXXXXXX, or undefined when the input is not a US number. */
export function normalizePhone(input: string): string | undefined {
  const digits = input.replace(/\D/g, "");
  const ten = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  return ten.length === 10 && /^[2-9]\d{2}[2-9]\d{6}$/.test(ten) ? `+1${ten}` : undefined;
}

export function normalizeEmail(input: string): string | undefined {
  const v = input.trim().toLowerCase();
  return v.length <= 254 && /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z0-9-]{2,}$/.test(v) ? v : undefined;
}

export const normalizeAddress = (channel: Channel, input: string) => (channel === "sms" ? normalizePhone(input) : normalizeEmail(input));

// GSM 03.38 basic set; characters in the extension table cost two septets.
const GSM_BASIC = new Set("@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà");
const GSM_EXTENDED = new Set("^{}\\[~]|€");

/** Segments a carrier bills for this text: 160/153 characters in GSM-7, 70/67 in UCS-2. */
export function smsSegments(body: string): number {
  let septets = 0;
  let gsm = true;
  for (const ch of body) {
    if (GSM_BASIC.has(ch)) septets += 1;
    else if (GSM_EXTENDED.has(ch)) septets += 2;
    else {
      gsm = false;
      break;
    }
  }
  if (gsm) return septets <= 160 ? 1 : Math.ceil(septets / 153);
  const units = body.length; // UTF-16 code units
  return units <= 70 ? 1 : Math.ceil(units / 67);
}

export const messageCostMicros = (channel: Channel, body: string) =>
  channel === "email" ? PRICE_MICROS.email : smsSegments(body) * PRICE_MICROS.smsSegment;

/** Replaces {{name}} with vars.name. Returns the names that had no value. */
export function renderTemplate(text: string, vars: Record<string, string>): { text: string; missing: string[] } {
  const missing: string[] = [];
  const out = text.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, name: string) => {
    const v = vars[name];
    if (v === undefined) {
      missing.push(name);
      return "";
    }
    return v;
  });
  return { text: out, missing: [...new Set(missing)] };
}

const STOP_WORDS = new Set(["STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT", "REVOKE", "OPTOUT"]);
const START_WORDS = new Set(["START", "UNSTOP", "YES"]);

/** What an inbound text asks for, by the carrier keyword conventions. */
export function inboundIntent(body: string): "stop" | "start" | undefined {
  const word = body.trim().toUpperCase().replace(/[^A-Z]/g, "");
  return STOP_WORDS.has(word) ? "stop" : START_WORDS.has(word) ? "start" : undefined;
}

export const withStopLine = (body: string) => (/\bSTOP\b/i.test(body) ? body : `${body.trimEnd()} Reply STOP to opt out.`);

/** Whether a text broadcast may go out now: 8 a.m. to 9 p.m. in the project's time zone. */
export function withinTextingHours(now: Date, timeZone: string): boolean {
  const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(now));
  return hour >= 8 && hour < 21;
}

export const monthStart = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
