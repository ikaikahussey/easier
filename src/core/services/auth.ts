import { and, count, desc, eq, gt, isNull, lt } from "drizzle-orm";
import { hashPassword, randomToken, sha256, sign, verify, verifyPassword } from "../crypto";
import { withSystem } from "../db/client";
import { loginAttempts, loginTokens, throttleEvents, users, waitlist } from "../db/schema";
import { siteAccessOpen } from "../launch";
import { siteTerms } from "../site-terms";
import type { Role } from "../workflow";
import { ForbiddenError, ValidationError, type Actor } from "./context";

const TOKEN_TTL_MS = 15 * 60 * 1000;
const MAX_TOKENS_PER_HOUR = 5;
/** Password sign-in locks for LOCKOUT_WINDOW_MS after MAX_FAILED_ATTEMPTS failures on an email. */
const MAX_FAILED_ATTEMPTS = 8;
const LOCKOUT_WINDOW_MS = 15 * 60 * 1000;
export const MIN_PASSWORD_LENGTH = 12;
const MAX_NAME_LENGTH = 120;
const MAX_PASSWORD_LENGTH = 200;
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

const emailList = (v: string | undefined) =>
  new Set((v ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean));

/** Staff roles come only from server configuration, never from user input. */
function configuredRole(email: string): Role | undefined {
  if (emailList(process.env.ADMIN_EMAILS).has(email)) return "admin";
  if (emailList(process.env.REVIEWER_EMAILS).has(email)) return "reviewer";
  return undefined;
}

/**
 * Before launch, sign-in is invite-only (SITE_ACCESS=invite, the default): staff, emails in
 * ACCESS_EMAILS, and existing users. Set SITE_ACCESS=open at launch.
 */
export const siteIsOpen = () => siteAccessOpen();

type UserRow = typeof users.$inferSelect;

/** Whether this account has accepted the site terms and privacy policy as they read today. */
const termsCurrent = (u: Pick<UserRow, "termsHash">) => u.termsHash === siteTerms().hash;

const toActor = (u: UserRow, role: Role = u.role as Role, emailVerified = !!u.emailVerifiedAt): Actor => ({
  id: u.id,
  email: u.email,
  role,
  emailVerified,
  termsAccepted: termsCurrent(u),
});

// ── Abuse throttle ───────────────────────────────────────────────────────────

const THROTTLE_RETENTION_MS = 24 * 3600_000;

/**
 * Counts a request against `key` and throws once more than `max` have arrived within
 * `windowMs`. Keys carry a hash of the caller's network address, never the address. Rows
 * older than a day are removed as new ones arrive.
 */
export async function throttle(key: string, max: number, windowMs: number): Promise<void> {
  await withSystem(async (tx) => {
    await tx.delete(throttleEvents).where(lt(throttleEvents.createdAt, new Date(Date.now() - THROTTLE_RETENTION_MS)));
    const [{ n }] = (await tx
      .select({ n: count() })
      .from(throttleEvents)
      .where(and(eq(throttleEvents.key, key), gt(throttleEvents.createdAt, new Date(Date.now() - windowMs))))) as [{ n: number }];
    if (n >= max) throw new ValidationError(["Too many requests from this network; try again later"]);
    await tx.insert(throttleEvents).values({ key });
  });
}

export const throttleKey = (purpose: string, address: string) => `${purpose}:${sha256(address)}`;

export type WaitlistKind = (typeof waitlist.$inferInsert)["kind"];

/** Adds an email to the launch waitlist. Repeat signups are ignored. */
export async function joinWaitlist(rawEmail: string, kind: WaitlistKind = "other"): Promise<void> {
  const email = normalizeEmail(rawEmail);
  if (!EMAIL.test(email)) throw new ValidationError(["Enter a valid email address"]);
  const k = kind === "nonprofit" || kind === "small_business" || kind === "aviation" || kind === "fuel_tanks" ? kind : "other";
  await withSystem((tx) => tx.insert(waitlist).values({ email, kind: k }).onConflictDoNothing());
}

/** Who asked through one public form, newest first. */
export async function waitlistRequests(actor: Actor, kind: NonNullable<WaitlistKind>): Promise<{ email: string; createdAt: Date }[]> {
  if (actor.role !== "admin") throw new ForbiddenError("Only admins see the waitlist");
  return withSystem((tx) =>
    tx.select({ email: waitlist.email, createdAt: waitlist.createdAt }).from(waitlist).where(eq(waitlist.kind, kind)).orderBy(desc(waitlist.createdAt)),
  );
}

const normalizeEmail = (e: string) => e.trim().toLowerCase();
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Whether this email may create or use an account before launch. */
const hasAccess = (email: string) => siteIsOpen() || !!configuredRole(email) || emailList(process.env.ACCESS_EMAILS).has(email);

/**
 * Issue a single-use sign-in token. Only its hash is stored. Returns undefined when the site
 * is invite-only and this email has no access; the email is added to the waitlist instead.
 */
export async function requestLogin(rawEmail: string): Promise<string | undefined> {
  const email = normalizeEmail(rawEmail);
  if (!EMAIL.test(email)) throw new ValidationError(["Enter a valid email address"]);
  const token = randomToken();
  return withSystem(async (tx) => {
    if (!hasAccess(email)) {
      const [existing] = await tx.select({ id: users.id }).from(users).where(eq(users.email, email));
      if (!existing) {
        await tx.insert(waitlist).values({ email }).onConflictDoNothing();
        return undefined;
      }
    }
    const [{ n }] = (await tx
      .select({ n: count() })
      .from(loginTokens)
      .where(and(eq(loginTokens.email, email), gt(loginTokens.createdAt, new Date(Date.now() - 3600_000))))) as [{ n: number }];
    if (n >= MAX_TOKENS_PER_HOUR) throw new ValidationError(["Too many sign-in requests; try again later"]);
    await tx.insert(loginTokens).values({ tokenHash: sha256(token), email, expiresAt: new Date(Date.now() + TOKEN_TTL_MS) });
    return token;
  });
}

/**
 * `signedInAs` is the account already signed in on the browser that opened the link. When the
 * link verifies an account for the first time, a password set at registration survives only if
 * that same browser holds the account's session: otherwise the password may have been chosen by
 * someone else who registered this address first.
 */
export async function consumeLogin(token: string, opts: { signedInAs?: string } = {}): Promise<Actor | undefined> {
  return withSystem(async (tx) => {
    const [row] = await tx
      .update(loginTokens)
      .set({ usedAt: new Date() })
      .where(and(eq(loginTokens.tokenHash, sha256(token)), isNull(loginTokens.usedAt), gt(loginTokens.expiresAt, new Date())))
      .returning();
    if (!row) return undefined;
    const role = configuredRole(row.email);
    const [existing] = await tx.select().from(users).where(eq(users.email, row.email));
    if (existing) {
      const patch: Partial<typeof users.$inferInsert> = {};
      if (role && existing.role !== role) patch.role = role;
      if (!existing.emailVerifiedAt) {
        patch.emailVerifiedAt = new Date();
        // A password set before anyone proved control of this address may belong to someone else
        // who registered it first. Drop it unless this browser registered the account; the owner
        // then sets their own after this link.
        if (existing.passwordHash && opts.signedInAs !== existing.id) Object.assign(patch, { passwordHash: null, passwordSetAt: null });
      }
      if (Object.keys(patch).length) await tx.update(users).set(patch).where(eq(users.id, existing.id));
      return toActor(existing, role ?? (existing.role as Role), true);
    }
    const [created] = await tx
      .insert(users)
      .values({ email: row.email, role: role ?? "client", emailVerifiedAt: new Date() })
      .returning();
    return toActor(created!, created!.role as Role, true);
  });
}

/**
 * Self-service registration: email (the username) and password. Returns undefined, with no
 * account created, when the email already has an account or has no pre-launch access (it joins
 * the waitlist), so the response does not say which. The returned token is a verification link.
 */
export async function signUp(
  rawEmail: string,
  password: string,
  rawName: string | undefined,
  /** Hash of the terms and privacy policy the sign-up form displayed. */
  acceptedTermsHash: string | undefined,
): Promise<{ actor: Actor; token: string } | undefined> {
  const email = normalizeEmail(rawEmail);
  const name = (rawName ?? "").trim().slice(0, MAX_NAME_LENGTH) || null;
  const issues: string[] = [];
  if (!EMAIL.test(email)) issues.push("Enter a valid email address");
  if (password.length < MIN_PASSWORD_LENGTH) issues.push(`Use at least ${MIN_PASSWORD_LENGTH} characters`);
  if (password.length > MAX_PASSWORD_LENGTH) issues.push(`Use at most ${MAX_PASSWORD_LENGTH} characters`);
  const terms = siteTerms();
  if (!acceptedTermsHash) issues.push("Accept the terms of service and privacy policy to create an account");
  else if (acceptedTermsHash !== terms.hash) issues.push("The terms changed after you opened this page. Reload and read them again");
  if (issues.length) throw new ValidationError(issues);
  const passwordHash = hashPassword(password);
  const token = randomToken();
  return withSystem(async (tx) => {
    const [existing] = await tx.select({ id: users.id }).from(users).where(eq(users.email, email));
    if (existing) return undefined;
    // Staff accounts start only from an emailed link, so a staff role is never granted to
    // someone who has not proved control of the address. Same response as "no access".
    if (configuredRole(email)) return undefined;
    if (!hasAccess(email)) {
      await tx.insert(waitlist).values({ email, kind: "nonprofit" }).onConflictDoNothing();
      return undefined;
    }
    const role = "client";
    const [created] = await tx
      .insert(users)
      .values({ email, name, role, passwordHash, passwordSetAt: new Date(), termsVersion: terms.version, termsHash: terms.hash, termsAcceptedAt: new Date() })
      .returning();
    await tx.insert(loginTokens).values({ tokenHash: sha256(token), email, expiresAt: new Date(Date.now() + TOKEN_TTL_MS) });
    return { actor: toActor(created!, role, false), token };
  });
}

/** Records the signed-in user's acceptance of the site terms and privacy policy shown to them. */
export async function acceptSiteTerms(userId: string, shownHash: string): Promise<void> {
  const terms = siteTerms();
  if (shownHash !== terms.hash) throw new ValidationError(["The terms changed after you opened this page. Reload and read them again"]);
  await withSystem((tx) =>
    tx.update(users).set({ termsVersion: terms.version, termsHash: terms.hash, termsAcceptedAt: new Date() }).where(eq(users.id, userId)),
  );
}

// ── Password sign-in ─────────────────────────────────────────────────────────
//
// A password is set only by a signed-in user, so the first sign-in (and any password reset)
// goes through the emailed link, which proves control of the address. The emailed link stays
// available as the fallback at any time.

export function checkPassword(password: string): void {
  const issues: string[] = [];
  if (password.length < MIN_PASSWORD_LENGTH) issues.push(`Use at least ${MIN_PASSWORD_LENGTH} characters`);
  if (password.length > MAX_PASSWORD_LENGTH) issues.push(`Use at most ${MAX_PASSWORD_LENGTH} characters`);
  if (issues.length) throw new ValidationError(issues);
}

/**
 * Sets or changes the signed-in user's password. A user who already has one must give it,
 * unless the session began with an emailed link (a reset), which already proved control of the address.
 */
export async function setPassword(userId: string, password: string, current?: string, opts: { viaLink?: boolean } = {}): Promise<void> {
  checkPassword(password);
  await withSystem(async (tx) => {
    const [u] = await tx.select({ hash: users.passwordHash }).from(users).where(eq(users.id, userId));
    if (!u) throw new ValidationError(["Account not found"]);
    if (u.hash && !opts.viaLink && !verifyPassword(current ?? "", u.hash)) throw new ValidationError(["Current password is incorrect"]);
    await tx.update(users).set({ passwordHash: hashPassword(password), passwordSetAt: new Date() }).where(eq(users.id, userId));
  });
}

export async function hasPassword(userId: string): Promise<boolean> {
  return withSystem(async (tx) => {
    const [u] = await tx.select({ hash: users.passwordHash }).from(users).where(eq(users.id, userId));
    return !!u?.hash;
  });
}

/**
 * Signs in with email and password. Returns undefined on any failure (unknown email, no
 * password set, wrong password) so the response does not reveal which. Throws when the email
 * is locked out after repeated failures.
 */
export async function loginWithPassword(rawEmail: string, password: string): Promise<Actor | undefined> {
  const email = normalizeEmail(rawEmail);
  if (!EMAIL.test(email) || !password) return undefined;
  return withSystem(async (tx) => {
    const [{ n }] = (await tx
      .select({ n: count() })
      .from(loginAttempts)
      .where(
        and(eq(loginAttempts.email, email), eq(loginAttempts.succeeded, false), gt(loginAttempts.createdAt, new Date(Date.now() - LOCKOUT_WINDOW_MS))),
      )) as [{ n: number }];
    if (n >= MAX_FAILED_ATTEMPTS) throw new ValidationError(["Too many failed sign-in attempts; try again in 15 minutes or use an emailed link"]);
    const [u] = await tx.select().from(users).where(eq(users.email, email));
    const ok = verifyPassword(password, u?.passwordHash); // runs scrypt even when there is no user
    await tx.insert(loginAttempts).values({ email, succeeded: ok });
    if (!ok || !u) return undefined;
    // A configured staff role applies only once the address is proved by an emailed link.
    const role = u.emailVerifiedAt ? configuredRole(u.email) : undefined;
    if (role && u.role !== role) await tx.update(users).set({ role }).where(eq(users.id, u.id));
    return toActor(u, role ?? (u.role as Role));
  });
}

/** Issues a fresh verification link for a signed-in, unverified account. */
export async function requestVerification(userId: string): Promise<{ email: string; token: string } | undefined> {
  const [u] = await withSystem((tx) => tx.select({ email: users.email, v: users.emailVerifiedAt }).from(users).where(eq(users.id, userId)));
  if (!u || u.v) return undefined;
  const token = await requestLogin(u.email);
  return token ? { email: u.email, token } : undefined;
}

export async function getActor(userId: string): Promise<Actor | undefined> {
  return withSystem(async (tx) => {
    const [u] = await tx.select().from(users).where(eq(users.id, userId));
    return u ? toActor(u) : undefined;
  });
}

export function sessionSecret(): string {
  const s = process.env.SESSION_SECRET;
  if (s && s.length >= 32) return s;
  if (process.env.NODE_ENV === "production") throw new Error("SESSION_SECRET (32+ characters) is required in production");
  return "easier-insecure-development-session-secret";
}

export function createSessionToken(userId: string, now = Date.now(), opts: { viaLink?: boolean } = {}): string {
  return sign(JSON.stringify({ uid: userId, exp: now + SESSION_TTL_MS, ...(opts.viaLink ? { link: 1 } : {}) }), sessionSecret());
}

export function readSessionToken(token: string | undefined, now = Date.now()): { uid: string; viaLink: boolean } | undefined {
  if (!token) return undefined;
  const payload = verify(token, sessionSecret());
  if (!payload) return undefined;
  try {
    const { uid, exp, link } = JSON.parse(payload) as { uid: string; exp: number; link?: number };
    return exp > now && typeof uid === "string" ? { uid, viaLink: link === 1 } : undefined;
  } catch {
    return undefined;
  }
}

/** Sends the sign-in link through Resend when configured; otherwise logs it for local development. */
export async function sendLoginLink(email: string, url: string, purpose: "sign-in" | "verify" = "sign-in"): Promise<void> {
  const key = process.env.RESEND_API_KEY;
  if (!key || process.env.MAIL_TRANSPORT === "log") {
    if (process.env.NODE_ENV === "production" && process.env.MAIL_TRANSPORT !== "log")
      throw new Error("RESEND_API_KEY is required in production (or MAIL_TRANSPORT=log for local testing)");
    console.info(`[easier] Sign-in link for ${email}: ${url}`);
    return;
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: process.env.MAIL_FROM ?? "easier.company <no-reply@easier.company>",
      to: email,
      subject: purpose === "verify" ? "Confirm your easier.company email" : "Your easier.company sign-in link",
      text:
        purpose === "verify"
          ? `Confirm this email address for easier.company: ${url}\n\nThis link expires in 15 minutes and works once. If you did not create an account, ignore this email.`
          : `Sign in to easier.company: ${url}\n\nThis link expires in 15 minutes and works once. If you did not request it, ignore this email.`,
    }),
  });
  if (!res.ok) throw new Error(`Email delivery failed (${res.status})`);
}
