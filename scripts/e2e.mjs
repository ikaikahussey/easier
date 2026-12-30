/**
 * End-to-end test against a production build, driving the real HTML forms without
 * JavaScript (server actions degrade to plain multipart POSTs). Exercises sign-in,
 * intake, upload, AI draft, reviewer claim/reclassify/approve, and tenant isolation.
 *
 *   npm run build && npm run e2e
 */
import { spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { parse } from "node-html-parser";

const PORT = 3100;
const BASE = `http://localhost:${PORT}`;
const PAY_PORT = 3101;
const PAY_TOKEN = "e2e-site-token";
const PAY_SECRET = "e2e-webhook-secret-0123456789";
const root = path.resolve(import.meta.dirname, "..");
const dbDir = mkdtempSync(path.join(tmpdir(), "easier-e2e-"));
let log = "";

/** Starts the production build. `overrides` change the environment for a second phase on the same database. */
function start(overrides = {}) {
  const child = spawn(path.join(root, "node_modules/.bin/next"), ["start", "-p", String(PORT)], {
    cwd: root,
    detached: true,
    env: {
      ...process.env,
      NODE_ENV: "production",
      PGLITE_DIR: dbDir,
      DATABASE_URL: "",
      ANTHROPIC_API_KEY: "",
      MAIL_TRANSPORT: "log",
      APP_URL: BASE,
      REVIEWER_EMAILS: "rita@easier.company",
      ADMIN_EMAILS: "ada@easier.company",
      PREPARER_OF_RECORD: "Rita Reyes, EA",
      ACCESS_EMAILS: "alice@a.org,bob@b.org,pw@a.org,signup@a.org",
      SITE_ACCESS: "",
      P120_ENABLED: "1",
      P135_ENABLED: "1",
      DESKS_ENABLED: "office-safety,tank-inspections",
      CONTACT_EMAIL: "hello@easier.company",
      SESSION_SECRET: "e2e-session-secret-0123456789abcdefghij",
      DATA_ENCRYPTION_KEY: Buffer.alloc(32, 3).toString("base64"),
      EASIER_URL: `http://localhost:${PAY_PORT}`,
      EASIER_TOKEN: PAY_TOKEN,
      EASIER_WEBHOOK_SECRET: PAY_SECRET,
      ...overrides,
    },
  });
  child.stdout.on("data", (d) => (log += d));
  child.stderr.on("data", (d) => (log += d));
  return child;
}
let server = start();

/**
 * A stand-in for Easier Pay, which opens Stripe's payment page in production. It hands out
 * payment pages, answers status from what the test marks paid, and keeps what it was asked.
 */
const payStack = { checkouts: [], paid: new Set() };
const payServer = createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  const send = (status, json) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(json));
  if (req.method === "GET" && req.url.startsWith("/checkout/")) return res.writeHead(200, { "content-type": "text/html" }).end("<html><body><h1>Stand-in payment page</h1></body></html>");
  if (req.headers.authorization !== `Bearer ${PAY_TOKEN}`) return send(401, { error: { code: "unauthorized", message: "unknown token" } });
  const asked = JSON.parse(body || "{}");
  if (req.url === "/pay/v1/checkout") {
    const id = `cs_test_${payStack.checkouts.length + 1}`;
    payStack.checkouts.push({ id, ...asked });
    return send(200, { checkoutId: id, url: `http://localhost:${PAY_PORT}/checkout/${id}`, applicationFeeCents: Math.round(asked.amountCents * 0.001), account: "stack" });
  }
  if (req.url === "/pay/v1/status") {
    const found = payStack.checkouts.findLast((c) => c.reference === asked.reference);
    if (!found) return send(404, { error: { code: "not_found", message: "checkout not found" } });
    return send(200, { checkoutId: found.id, reference: found.reference, status: payStack.paid.has(found.reference) ? "paid" : "open", amountCents: found.amountCents });
  }
  send(404, { error: { code: "not_found", message: "no such operation" } });
}).listen(PAY_PORT);

async function ready() {
  for (let i = 0; i < 60 && !log.includes("Ready"); i++) await sleep(500);
  assert.ok(log.includes("Ready"), `server did not start:\n${log}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Browser {
  jar = new Map();
  /** Every cookie the browser holds, the session first. */
  get cookie() {
    return [...this.jar].sort(([a], [b]) => (b === "ec_session") - (a === "ec_session")).map(([k, v]) => `${k}=${v}`).join("; ");
  }
  /** Stands in for the address the hosting platform reports for the visitor. */
  address = "";
  async request(url, init = {}) {
    const res = await fetch(new URL(url, BASE), {
      ...init,
      redirect: "manual",
      headers: { ...(init.headers ?? {}), cookie: this.cookie, origin: BASE, ...(this.address ? { "x-forwarded-for": this.address } : {}) },
    });
    for (const set of res.headers.getSetCookie()) {
      const [, name, value] = set.match(/^([^=]+)=([^;]*)/);
      if (value) this.jar.set(name, value);
      else this.jar.delete(name);
    }
    return res;
  }
  /** GET following redirects; returns final URL, status, and parsed HTML. */
  async get(url) {
    let res = await this.request(url);
    let current = new URL(url, BASE).toString();
    for (let i = 0; i < 5 && res.status >= 300 && res.status < 400; i++) {
      current = new URL(res.headers.get("location"), current).toString();
      res = await this.request(current);
    }
    const html = await res.text();
    return { url: current, status: res.status, html, doc: parse(html), headers: res.headers };
  }
  /** Fill and submit a form on a page, like a browser with JavaScript disabled. */
  async submit(page, match, values = {}, files = {}) {
    const form = page.doc.querySelectorAll("form").find(match);
    assert.ok(form, `form not found on ${page.url}`);
    const fd = new FormData();
    const seen = new Set();
    for (const el of form.querySelectorAll("input, select, textarea")) {
      const name = el.getAttribute("name");
      if (!name || seen.has(name)) continue;
      const type = el.getAttribute("type");
      if (type === "file") continue;
      if (type === "radio" || type === "checkbox") {
        if (name in values) {
          if (!seen.has(name) && values[name] !== false) fd.append(name, values[name] === true ? "on" : values[name]);
          seen.add(name);
        } else if (el.hasAttribute("checked")) {
          fd.append(name, el.getAttribute("value") ?? "on");
          seen.add(name);
        }
        continue;
      }
      seen.add(name);
      let v = values[name];
      if (v === undefined) {
        if (el.tagName === "SELECT") v = el.querySelector("option[selected]")?.getAttribute("value") ?? "";
        else if (el.tagName === "TEXTAREA") v = el.text;
        else v = el.getAttribute("value") ?? "";
      }
      fd.append(name, String(v));
    }
    for (const [k, v] of Object.entries(values)) if (!seen.has(k) && v !== false) fd.append(k, String(v));
    for (const [k, f] of Object.entries(files)) fd.append(k, new Blob([f.content], { type: "text/csv" }), f.name);
    const res = await this.request(page.url, { method: "POST", body: fd });
    const loc = res.headers.get("location");
    if (loc) return this.get(new URL(loc, page.url).toString());
    const html = await res.text();
    return { url: page.url, status: res.status, html, doc: parse(html), headers: res.headers };
  }
}

/** The emailed-link form on /login: has an email field and no password field. */
const linkForm = (f) => !!f.querySelector("input[name=email]") && !f.querySelector("input[name=password]");
const passwordForm = (f) => !!f.querySelector("input[name=password]") && !f.querySelector("input[name=confirm]");

const termsForm = (f) => !!f.querySelector("input[name=termsHash]") && !f.querySelector("input[name=confirm]");

/** First sign-in goes through the emailed link; a user with no password lands on the set-password page. */
async function signIn(email) {
  const b = new Browser();
  const login = await b.get("/login");
  const before = log.length;
  const sent = await b.submit(login, linkForm, { email });
  assert.match(sent.html, /sign-in link is on its way/);
  await sleep(200);
  const link = log.slice(before).match(/Sign-in link for \S+: (\S+)/)?.[1];
  assert.ok(link, "sign-in link was not logged");
  const verify = await b.get(link);
  let after = await b.submit(verify, (f) => !!f.querySelector("input[name=token]"));
  assert.ok(b.cookie.startsWith("ec_session="), "no session cookie");
  if (/\/account\/password\?setup=1$/.test(after.url)) {
    // No password yet: skip past setup to the home page, as a user keeping emailed links would.
    const home = after.doc.querySelector("a[href='/app'], a[href='/review']")?.getAttribute("href");
    assert.ok(home, "setup page has no skip link");
    after = await b.get(home);
  }
  // An account created by an emailed link has not seen the site terms: accept them, as the page asks.
  if (/\/app/.test(after.url) && after.doc.querySelector("input[name=termsHash]")) {
    assert.ok(!after.doc.querySelector("input[name=ein]"), "organization form offered before the terms were accepted");
    const refused = await b.submit(after, termsForm, { accept: false });
    assert.match(text(refused), /Check the box to accept/);
    const url = after.url;
    await b.submit(after, termsForm, { accept: true });
    after = await b.get(url);
    assert.ok(!after.doc.querySelector("input[name=termsHash]"), "terms still requested after acceptance");
    assert.ok(after.doc.querySelector("input[name=ein]"), "organization form missing after the terms were accepted");
  }
  return { b, landing: after };
}

const fixture = (n) => readFileSync(path.join(root, "tests/fixtures", n), "utf8");
const text = (page) => page.doc.text.replace(/\s+/g, " ");

async function main() {
  await ready();

  // Public teaser: headline and waitlist only; everything else needs a sign-in.
  const anon = new Browser();
  const home = await anon.get("/");
  assert.equal(home.status, 200);
  assert.match(text(home), /Business chores\s*made easier\./);
  assert.match(text(home), /Join the waitlist/);
  for (const area of ["Taxes", "Books", "Audit readiness", "Securities", "Documents", "Fundraising research"])
    assert.match(text(home), new RegExp(area));
  // Lines that need a licensing structure we do not have are not advertised.
  assert.doesNotMatch(text(home), /Annual nonprofit audits|capacity studies|legal paperwork|we pay Social Security/);
  assert.match(home.html, /href="#waitlist"/);
  assert.ok(home.doc.querySelector("#waitlist"), "waitlist anchor target missing");
  assert.doesNotMatch(text(home), /Labor Pledge|\$23\.08|Form 990 preparation|\$1,950/);
  // Each product has its own address, linked from the teaser and open without an account.
  for (const p of ["/part-120", "/part-135", "/form-990", "/books"]) {
    assert.ok(home.doc.querySelector(`main a[href="${p}"]`), `${p} not linked from the teaser`);
    const product = await anon.get(p);
    assert.equal(product.status, 200);
    assert.ok(product.url.endsWith(p), `${p} is gated`);
  }
  assert.doesNotMatch(home.html, /href="\/labor-pledge"/);
  // Every control-looking element must do something: no decorative window buttons or status text.
  assert.doesNotMatch(home.html, /titlebar-buttons|>Ready</);
  for (const el of home.doc.querySelectorAll(".btn")) assert.ok(el.getAttribute("href") || el.tagName === "BUTTON", "inert .btn");
  assert.equal(home.headers.get("x-frame-options"), "DENY");
  assert.match(home.headers.get("content-security-policy"), /frame-ancestors 'none'/);
  for (const p of ["/labor-pledge", "/app", "/review"]) assert.match((await anon.get(p)).url, /\/login$/, `${p} is not gated`);
  // The terms and privacy policy are public in every mode, name the contact address, and are linked from the footer.
  for (const [p, title] of [["/terms", "Terms of service"], ["/privacy", "Privacy policy"]]) {
    const doc = await anon.get(p);
    assert.equal(doc.status, 200);
    assert.match(text(doc), new RegExp(`${title}.*hello@easier\\.company`));
    assert.ok(home.doc.querySelector(`footer a[href="${p}"]`), `${p} not linked from the footer`);
  }
  assert.match(await (await anon.request("/robots.txt")).text(), /Disallow: \/app/);
  // Shared links show the brand mark: every public page names an icon and a preview image that load signed out.
  for (const url of ["/", "/part-120", "/part-135", "/form-990", "/books", "/fuel-tanks", "/labor-pledge"]) {
    const { doc } = await anon.get(url);
    const meta = (p) => doc.querySelector(`meta[property="${p}"]`)?.getAttribute("content");
    assert.equal(meta("og:title"), doc.querySelector("title").text, `${url} preview title`);
    const icon = doc.querySelector('link[rel="apple-touch-icon"]')?.getAttribute("href");
    assert.ok(meta("og:image")?.startsWith(BASE), `${url} preview image address: ${meta("og:image")}`);
    for (const src of [meta("og:image"), icon]) {
      const res = await anon.request(src);
      assert.equal(res.status, 200, `${url}: ${src}`);
      assert.equal(res.headers.get("content-type"), "image/png");
    }
  }
  assert.match(text(await anon.get("/signup")), /Invitation only until launch/);

  const joined = await anon.submit(home, (f) => !!f.querySelector("select[name=kind]"), { email: "Owner@Shop.com", kind: "small_business" });
  assert.match(text(joined), /You're on the list/);
  const badJoin = await anon.submit(home, (f) => !!f.querySelector("select[name=kind]"), { email: "nope", kind: "nonprofit" });
  assert.match(text(badJoin), /Enter a valid email address/);

  // Uninvited sign-in: same message, no link issued.
  const stranger = new Browser();
  const before = log.length;
  const strangerSent = await stranger.submit(await stranger.get("/login"), linkForm, { email: "stranger@x.org" });
  assert.match(strangerSent.html, /sign-in link is on its way/);
  await sleep(200);
  assert.doesNotMatch(log.slice(before), /Sign-in link for stranger@x\.org/);
  // Password sign-in with no account, or wrong password, gives one generic message.
  const strangerPw = await stranger.submit(await stranger.get("/login"), passwordForm, { email: "stranger@x.org", password: "whatever-this-is-12" });
  assert.match(text(strangerPw), /Email or password is incorrect/);
  assert.ok(!stranger.cookie.startsWith("ec_session="), "stranger got a session");

  // Password: set after the first emailed-link sign-in, then used for the next sign-in.
  {
    const { b: first, landing: setup } = await signIn("pw@a.org");
    assert.match(setup.url, /\/app$/);
    const page = await first.get("/account/password");
    assert.match(text(page), /Set a password/);
    const mismatch = await first.submit(page, (f) => !!f.querySelector("input[name=confirm]"), { password: "a strong passphrase", confirm: "different passphrase" });
    assert.match(text(mismatch), /Passwords do not match/);
    const tooShort = await first.submit(page, (f) => !!f.querySelector("input[name=confirm]"), { password: "short", confirm: "short" });
    assert.match(text(tooShort), /at least 12/);
    const saved = await first.submit(page, (f) => !!f.querySelector("input[name=confirm]"), { password: "a strong passphrase", confirm: "a strong passphrase" });
    assert.match(text(saved), /Password saved/);
    assert.match(text(await first.get("/account/password")), /Reset password/); // this session came from a link
    const second = new Browser();
    const wrong = await second.submit(await second.get("/login"), passwordForm, { email: "pw@a.org", password: "not the passphrase" });
    assert.match(text(wrong), /Email or password is incorrect/);
    const right = await second.submit(await second.get("/login"), passwordForm, { email: "PW@a.org", password: "a strong passphrase" });
    assert.match(right.url, /\/app$/);
    assert.ok(second.cookie.startsWith("ec_session="), "password sign-in set no session");
    assert.match(text(await second.get("/account/password")), /Change password/); // password session: current required
    // The emailed link still works for the same account and goes straight home (password already set),
    // and because it proved control of the address it allows a reset without the current password.
    const { b: third, landing: again } = await signIn("pw@a.org");
    assert.match(again.url, /\/app\?verified=1$/);
    const resetPage = await third.get("/account/password");
    assert.match(text(resetPage), /Reset password/);
    assert.ok(!resetPage.doc.querySelector("input[name=current]"), "reset asked for the current password");
    const reset = await third.submit(resetPage, (f) => !!f.querySelector("input[name=confirm]"), { password: "a replacement passphrase", confirm: "a replacement passphrase" });
    assert.match(text(reset), /Password saved/);
    const fourth = new Browser();
    assert.match((await fourth.submit(await fourth.get("/login"), passwordForm, { email: "pw@a.org", password: "a replacement passphrase" })).url, /\/app$/);
  }

  // Sign-up: email and password create the account and sign in; the emailed link confirms the address.
  {
    const signupForm = (f) => !!f.querySelector("input[name=name]") && !!f.querySelector("input[name=confirm]");
    const nb = new Browser();
    const page = await nb.get("/signup");
    const mismatch = await nb.submit(page, signupForm, { name: "Sam", email: "signup@a.org", password: "a signup passphrase", confirm: "nope", accept: true });
    assert.match(text(mismatch), /Passwords do not match/);
    // Uninvited: generic message, no session.
    const uninvited = await nb.submit(page, signupForm, { name: "X", email: "uninvited@a.org", password: "a signup passphrase", confirm: "a signup passphrase", accept: true });
    assert.match(text(uninvited), /could not create an account/);
    assert.ok(!nb.cookie.startsWith("ec_session="), "uninvited sign-up got a session");
    // The terms box must be checked.
    const unaccepted = await nb.submit(page, signupForm, { name: "Sam Signup", email: "Signup@A.org", password: "a signup passphrase", confirm: "a signup passphrase", accept: false });
    assert.match(text(unaccepted), /Accept the terms of service and privacy policy/);
    assert.ok(!nb.cookie.startsWith("ec_session="), "sign-up without the terms got a session");
    const before = log.length;
    const created = await nb.submit(page, signupForm, { name: "Sam Signup", email: "Signup@A.org", password: "a signup passphrase", confirm: "a signup passphrase", accept: true });
    assert.match(created.url, /\/app\?welcome=1$/);
    assert.match(text(created), /Your account is ready/);
    assert.match(text(created), /Confirm your email/);
    assert.ok(!created.doc.querySelector("input[name=ein]"), "organization form offered before the email was confirmed");
    await sleep(200);
    const link = log.slice(before).match(/Sign-in link for signup@a\.org: (\S+)/)?.[1];
    assert.ok(link, "verification link was not logged");
    // Duplicate sign-up is refused generically; the password still works.
    const dup = await new Browser().submit(await new Browser().get("/signup"), signupForm, { name: "Z", email: "signup@a.org", password: "another passphrase!", confirm: "another passphrase!", accept: true });
    assert.match(text(dup), /could not create an account/);
    const again = new Browser();
    assert.match((await again.submit(await again.get("/login"), passwordForm, { email: "signup@a.org", password: "a signup passphrase" })).url, /\/app$/);
    // Following the link confirms the address and clears the banner.
    const verified = await again.submit(await again.get(link), (f) => !!f.querySelector("input[name=token]"));
    assert.match(text(verified), /Email confirmed/);
    const confirmed = await again.get("/app");
    assert.doesNotMatch(text(confirmed), /Confirm your email/);
    assert.ok(confirmed.doc.querySelector("input[name=ein]"), "organization form missing after confirmation");
    assert.ok(!confirmed.doc.querySelector("input[name=termsHash]"), "terms requested again after sign-up accepted them");
  }

  // Client A: organization, intake, upload, submit
  const { b: alice, landing } = await signIn("alice@a.org");
  assert.match(landing.url, /\/app$/);
  const full = await alice.get("/");
  assert.match(text(full), /The Labor Pledge/);
  assert.match(text(full), /hours × \$23\.08 × 12\.4% = \$\d+\.\d\d/);
  assert.match(full.html, /href="\/labor-pledge"/);
  const pledgePage = await alice.get("/labor-pledge");
  assert.equal(pledgePage.status, 200);
  assert.match(text(pledgePage), /Human hours × \$23\.08 × 12\.4% = contribution/);
  assert.match(text(pledgePage), /Monthly close/);
  assert.match(text(pledgePage), /17\.85 hours × \$23\.08 = \$411\.98 of labor × 12\.4% = \$51\.09 contributed/);
  let page = await alice.submit(landing, (f) => !!f.querySelector("input[name=website]"), { name: "Kōkua Learning Center" });
  const start = page.doc.querySelectorAll("a").find((a) => /product=form-990/.test(a.getAttribute("href") ?? ""));
  assert.ok(start, "start link missing");
  const intakePage = await alice.get(start.getAttribute("href"));

  const yes = (k) => [k, "yes"];
  const no = (k) => [k, "no"];
  const intake = Object.fromEntries([
    ["period", "2025-12-31"],
    ["subsection", "501c3"],
    no("privateFoundation"),
    ["mission", "Provide after-school learning and college access for youth."],
    ["programs.0.name", "After-school learning"],
    ["programs.0.description", "Daily tutoring for grades 3-8."],
    ["programs.0.beneficiaries", "220 students"],
    ["programs.0.share", "70"],
    ["programs.1.name", "College access"],
    ["programs.1.description", "Advising and scholarships."],
    ["programs.1.share", "30"],
    ["officers.0.name", "Leilani Kahale"],
    ["officers.0.title", "Executive Director"],
    ["officers.0.position", "officer"],
    ["officers.0.hours", "40"],
    ["officers.0.compensation", "95000"],
    ["officers.1.name", "Sam Ortiz"],
    ["officers.1.title", "Board Chair"],
    ["officers.1.position", "director"],
    ["officers.1.hours", "2"],
    ["officers.1.compensation", "0"],
    ["employees", "7"],
    no("unrelatedCompensation"),
    ["street", "1234 Kalihi St"], ["city", "Honolulu"], ["state", "HI"], ["zip", "96819"], ["phone", "808-555-0100"],
    ["principalOfficer", "Leilani Kahale"], ["yearFormed", "2012"], ["domicileState", "HI"],
    ["orgForm", "corporation"], ["accountingMethod", "accrual"],
    ["votingMembers", "1"],
    ["independentMembers", "1"],
    no("familyRelationships"), yes("minutesKept"), yes("conflictPolicy"), yes("whistleblowerPolicy"),
    no("documentRetentionPolicy"), yes("compensationProcess"),
    ["formReviewProcess", "The Finance Committee reviews the draft before filing."],
    ["documentsAvailability", "own_website"],
    yes("contributorOver5000"), no("lobbying"), no("politicalCampaign"), no("auditedFinancials"),
    no("noncashOver25000"), no("highComp"), no("interestedTransactions"), no("relatedOrganizations"),
    no("foreignActivities"),
    ["programPct", "75"], ["managementPct", "15"], ["fundraisingPct", "10"],
  ]);

  // Validation error keeps submitted values
  const bad = await alice.submit(intakePage, (f) => !!f.querySelector("input[name=mission]") || !!f.querySelector("textarea[name=mission]"), {
    ...intake,
    programPct: "abc",
  });
  assert.match(text(bad), /Program \(%\)/, "validation message missing");
  assert.equal(bad.doc.querySelector("textarea[name=mission]")?.text, intake.mission, "intake values were lost");

  page = await alice.submit(intakePage, (f) => !!f.querySelector("textarea[name=mission]"), intake);
  const engagementUrl = page.url;
  assert.match(engagementUrl, /\/engagements\/[0-9a-f-]{36}$/, `unexpected ${engagementUrl}: ${text(page).slice(0, 300)}`);
  assert.match(text(page), /Awaiting documents/);

  // Client revises answers to add schedule detail; saved answers come back prefilled.
  const editLink = page.doc.querySelectorAll("a").find((a) => /\/intake$/.test(a.getAttribute("href") ?? ""));
  assert.ok(editLink, "edit answers link missing");
  const editPage = await alice.get(editLink.getAttribute("href"));
  assert.equal(editPage.doc.querySelector("input[name='officers.0.name']")?.getAttribute("value"), "Leilani Kahale", "saved answers not prefilled");
  assert.ok(editPage.doc.querySelector("details summary"), "schedule sections are not collapsible");
  page = await alice.submit(editPage, (f) => !!f.querySelector("input[name=engagementId]") && !!f.querySelector("textarea[name=mission]"), {
    charityStatus: "publicly_supported",
    exemptSinceYear: "2012",
    "supportHistory.0.year": "2021", "supportHistory.0.contributions": "300000", "supportHistory.0.relatedReceipts": "40000", "supportHistory.0.investmentIncome": "1000",
    "supportHistory.1.year": "2022", "supportHistory.1.contributions": "340000", "supportHistory.1.relatedReceipts": "40000", "supportHistory.1.investmentIncome": "1000",
    "supportHistory.2.year": "2023", "supportHistory.2.contributions": "380000", "supportHistory.2.relatedReceipts": "40000", "supportHistory.2.investmentIncome": "1000",
    "supportHistory.3.year": "2024", "supportHistory.3.contributions": "410000", "supportHistory.3.relatedReceipts": "40000", "supportHistory.3.investmentIncome": "1000",
    "contributors.0.name": "Ana Lee", "contributors.0.address": "1 Pali Hwy, Honolulu, HI", "contributors.0.kind": "individual", "contributors.0.amount": "10000", "contributors.0.fiveYearTotal": "60000",
    "contributors.1.name": "Hale Foundation", "contributors.1.address": "2 Bishop St, Honolulu, HI", "contributors.1.kind": "foundation", "contributors.1.amount": "150000", "contributors.1.fiveYearTotal": "500000",
    "events.0.name": "Annual Gala", "events.0.grossReceipts": "30000", "events.0.contributions": "18000", "events.0.food": "6000", "events.0.rent": "3000",
    grantRecords: "yes",
    grantMonitoring: "Scholarships are paid directly to colleges after enrollment is verified.",
    // Parts V, VI, XII
    forms1096Count: "0", backupWithholding: "yes", employmentReturnsFiled: "yes",
    managementCompany: "no", governingDocChanges: "no", assetDiversion: "no", hasMembers: "no", membersElect: "no", membersApprove: "no",
    committeeMinutes: "yes", unreachableOfficer: "no", localChapters: "no", boardCopyBeforeFiling: "yes", annualDisclosure: "yes",
    otherOfficerCompProcess: "yes", jointVenture: "no", statesFiled: "HI", booksCustodianName: "Mei Tanaka",
    compiledOrReviewed: "no", singleAuditRequired: "no",
    "grantsToIndividuals.0.type": "College scholarships", "grantsToIndividuals.0.recipients": "12", "grantsToIndividuals.0.cash": "12000",
  });
  assert.equal(page.url, engagementUrl, `answers were not saved: ${text(page).slice(0, 300)}`);
  assert.match(text(page), /intake updated/);

  page = await alice.submit(page, (f) => !!f.querySelector("input[type=file]"), {}, { file: { name: "tb.csv", content: fixture("tb-990.csv") } });
  assert.match(text(page), /Uploaded: tb\.csv/);

  // Engagement terms come first: submit is disabled, and forcing it is refused.
  const submitForm = (f) => f.querySelector("input[name=action]")?.getAttribute("value") === "submit";
  assert.ok(page.doc.querySelectorAll("form").find(submitForm).querySelector("button[disabled]"), "submit enabled before terms");
  assert.match(text(page), /This letter confirms the terms under which Rita Reyes, EA/);
  assert.match(text(page), /Anthropic, PBC/);
  page = await alice.submit(page, submitForm);
  assert.match(text(page), /Accept the engagement letter and the consent/);
  const termsForm = (doc) => (f) => f.querySelector("input[name=document]")?.getAttribute("value") === doc;
  page = await alice.submit(page, termsForm("engagement_letter"), { accept: true, signerName: "", signerTitle: "" });
  assert.match(text(page), /Type your full name/);
  for (const doc of ["engagement_letter", "irc_7216"])
    page = await alice.submit(page, termsForm(doc), { accept: true, signerName: "Leilani Kahale", signerTitle: "Executive Director" });
  assert.match(text(page), /Engagement letter: accepted by Leilani Kahale, Executive Director/);
  assert.match(text(page), /consent accepted/);
  page = await alice.submit(page, submitForm);
  assert.match(text(page), /In review/);
  assert.match(text(page), /could not be classified/);
  assert.match(text(page), /Statement of Functional Expenses/);
  assert.match(text(page), /Schedule A Part II, Section C/);
  assert.match(text(page), /73\.70%/);
  assert.match(text(page), /Schedule G Part II: fundraising events/);
  assert.match(text(page), /Labor Pledge: this work would take a person about [\d.]+ hours\. At a living wage of \$23\.08 an hour, that is \$[\d,.]+ of labor\. From this fee,\s*easier.company contributes \$[\d.]+ \(12\.4%\)/);
  const engagementId = engagementUrl.split("/").pop();

  // Client B cannot reach client A's engagement
  const { b: bob } = await signIn("bob@b.org");
  const blocked = await bob.get(`/engagements/${engagementId}`);
  assert.equal(blocked.status, 404, "cross-tenant access was not blocked");

  // Reviewer: claim, reclassify, approve
  const { b: rita, landing: queue } = await signIn("rita@easier.company");
  assert.match(queue.url, /\/review$/);
  assert.match(text(queue), /Kōkua Learning Center/);
  let review = await rita.get(`/review/${engagementId}`);
  assert.match(text(review), /sealed until this engagement is assigned/);
  assert.doesNotMatch(review.html, /Leilani/, "unclaimed reviewer saw client content");
  review = await rita.submit(review, (f) => !!f.querySelector("input[name=engagementId]"));
  assert.match(text(review), /Account classification/);
  assert.match(text(review), /Timer running/, "claiming did not start the review timer");
  assert.match(text(review), /cannot sign until an admin verifies your credential/);

  review = await rita.submit(review, (f) => !!f.querySelector("select[name='map:6900']"), {
    "map:6900": "IX.13",
    "text:program.0": "Daily tutoring and homework help for 220 students in grades 3-8.",
  });
  assert.doesNotMatch(text(review), /could not be classified/);
  const approveForm = (f) => f.querySelector("input[name=action]")?.getAttribute("value") === "approve";
  assert.ok(review.doc.querySelectorAll("form").find(approveForm).querySelector("button[disabled]"), "approve enabled for unverified reviewer");
  review = await rita.submit(review, approveForm);
  assert.match(text(review), /credential has not been verified/);

  // Reviewer records a credential; an admin verifies it.
  let profile = await rita.get("/review/profile");
  profile = await rita.submit(profile, (f) => !!f.querySelector("input[name=ptin]"), {
    name: "Rita Reyes",
    credentialType: "EA",
    credentialNumber: "00123456",
    credentialJurisdiction: "IRS",
    ptin: "P01234567",
    efin: "123456",
  });
  assert.match(text(profile), /Saved\. An admin will verify it/);
  const { b: ada, landing: adaLanding } = await signIn("ada@easier.company");
  assert.match(adaLanding.url, /\/review$/);
  assert.match((await rita.get("/admin")).url, /\/review$/, "reviewer reached the admin page");
  let admin = await ada.get("/admin");
  assert.match(text(admin), /EA 00123456 \(IRS\)/);
  admin = await ada.submit(admin, (f) => f.querySelector("input[name=verified]")?.getAttribute("value") === "yes");
  assert.match(admin.html, /value="no"/, "credential not verified");

  review = await rita.get(`/review/${engagementId}`);
  review = await rita.submit(review, approveForm);
  assert.match(text(review), /Approved/);
  assert.doesNotMatch(text(review), /Timer running/, "approval did not stop the timer");

  // Manual time for work outside the platform.
  review = await rita.submit(review, (f) => !!f.querySelector("input[name=minutes]"), { minutes: "50", note: "Keyed return into Tax990" });
  assert.match(text(review), /time added/);

  // Deliver, record e-filing, then IRS acceptance.
  review = await rita.submit(review, (f) => f.querySelector("input[name=action]")?.getAttribute("value") === "deliver");
  assert.match(text(review), /Delivered/);
  const fileForm = (f) => f.querySelector("input[name=action]")?.getAttribute("value") === "record_filing";
  review = await rita.submit(review, fileForm, { submissionId: "not-an-id" });
  assert.match(text(review), /20-character IRS submission ID/);
  review = await rita.submit(review, fileForm, { submissionId: "12345620263200000abc" });
  assert.match(text(review), /Filed/);
  review = await rita.submit(review, (f) => f.querySelector("input[name=action]")?.getAttribute("value") === "record_acceptance");
  assert.match(text(review), /Accepted by IRS/);
  assert.match(text(review), /12345620263200000abc/);

  // The keying sheet lists every exported line.
  const sheet = await rita.get(`/engagements/${engagementId}/package/return.csv`);
  assert.equal(sheet.status, 200, "return.csv not served");
  assert.match(sheet.headers.get("content-type"), /text\/csv/);
  assert.match(sheet.html, /^field,value\r\n/);
  assert.match(sheet.html, /partI\.12_totalRevenue\.currentYear,487500/);
  assert.equal((await bob.get(`/engagements/${engagementId}/package/return.csv`)).status, 404);

  // Admin records the invoice and sees the pilot gate.
  const invoiced = new Date().toISOString().slice(0, 10);
  admin = await ada.get("/admin");
  assert.match(text(admin), /Full 990, mean reviewer hours/);
  assert.match(text(admin), /1 \/ 0/, "accepted count missing");
  admin = await ada.submit(admin, (f) => f.querySelector("input[name=engagementId]")?.getAttribute("value") === engagementId, {
    amount: "1950",
    issuedOn: invoiced,
    paidOn: invoiced,
    reference: "INV-001",
  });
  assert.match(text(admin), new RegExp(`\\$1,950\\.00 issued ${invoiced}, paid ${invoiced}`));

  // The approved return downloads as line-numbered data.
  const exported = await rita.get(`/engagements/${engagementId}/package/return.json`);
  assert.equal(exported.status, 200, "return.json not served");
  const ret = JSON.parse(exported.html);
  assert.equal(ret.form, "990");
  assert.equal(ret.partI["12_totalRevenue"].currentYear, 487500);
  assert.equal(ret.form8879TE.partI["1b_totalRevenue"], 487500);
  assert.ok(Array.isArray(ret.partIV) && ret.partIV.length === 53, "Part IV missing from export");

  // Client sees the signed package; edited narrative appears
  const pkg = await alice.get(`/engagements/${engagementId}/package`);
  assert.equal(pkg.status, 200);
  assert.match(text(pkg), /Daily tutoring and homework help/);
  assert.match(text(pkg), /Approved \d{4}-\d{2}-\d{2} by Rita Reyes, EA/);
  assert.match(text(pkg), /Submission ID: 12345620263200000abc/);
  const bobPkg = await bob.get(`/engagements/${engagementId}/package`);
  assert.equal(bobPkg.status, 404);

  const audit = await alice.get(engagementUrl);
  assert.match(text(audit), /staff viewed/);
  // Part 120 Compliance Desk: enrollment, the clearance gate, the roster export, a draw, and isolation.
  {
    const op = (name) => (f) => f.querySelector("input[name=op]")?.getAttribute("value") === name;
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Pacific/Honolulu" }).format(new Date());
    const deskLink = (await alice.get("/app")).doc.querySelectorAll("a").find((a) => /^\/p120\//.test(a.getAttribute("href") ?? ""));
    assert.ok(deskLink, "Part 120 link missing from the organization page");
    assert.match(text(await alice.get("/")), /Part 120 Compliance Desk.*Beta\. Signed by: your own designated employer representative/);
    const deskUrl = deskLink.getAttribute("href");
    let desk = await alice.get(deskUrl);
    assert.match(text(desk), /Start the program/);
    assert.match(desk.headers.get("cache-control"), /no-store/);
    const enrollment = { operation: "part135", timeZone: "Pacific/Honolulu", registrationKind: "a449", registrationRef: "A449 / KLC", signerName: "Alice Akana", signerTitle: "Director of Operations" };
    assert.match(text(desk), /We are not your designated employer representative/);
    const unaccepted = await alice.submit(desk, op("enroll"), enrollment);
    assert.match(text(unaccepted), /Accept the terms to start the program/);
    const badEnroll = await alice.submit(desk, op("enroll"), { ...enrollment, accept: true, timeZone: "Mars/Olympus" });
    assert.match(text(badEnroll), /Time zone is not valid/);
    desk = await alice.submit(desk, op("enroll"), { ...enrollment, accept: true });
    assert.match(text(desk), /No open items/);
    assert.match(text(desk), /representative: alice@a\.org/);
    assert.match(text(desk), /Terms version \S+, accepted by Alice Akana, Director of Operations/);

    let roster = await alice.get(`${deskUrl}?view=roster`);
    roster = await alice.submit(roster, op("add_person"), { name: "Hana Kim", title: "Mechanic", functions: "maintenance" });
    assert.match(text(roster), /Hana Kim/);
    assert.match(text(roster), /Blocked from safety-sensitive duty\. Pre-employment drug test not ordered/);
    assert.ok(roster.doc.querySelectorAll("form").find(op("assign_duty")).querySelector("button[disabled]"), "assign button is enabled while blocked");
    // The server refuses even if the disabled button is bypassed.
    const refused = await alice.submit(roster, op("assign_duty"));
    assert.match(text(refused), /Duty assignment blocked/);

    roster = await alice.submit(roster, op("order_test"));
    assert.match(text(roster), /ordered \d{4}-\d{2}-\d{2}, pending/);
    roster = await alice.submit(roster, op("result"), { result: "negative", collectedOn: today, verifiedOn: today });
    roster = await alice.submit(roster, op("consent"), { on: today });
    roster = await alice.submit(roster, op("asked"), { on: today });
    roster = await alice.submit(roster, op("no_prior_dot"));
    assert.match(text(roster), /Cleared/);
    assert.ok(!roster.doc.querySelectorAll("form").find(op("assign_duty")).querySelector("button[disabled]"), "assign button still disabled when cleared");
    roster = await alice.submit(roster, op("assign_duty"));
    assert.match(text(roster), /On duty/);
    assert.match(text(roster), new RegExp(`First safety-sensitive duty: ${today}`));

    const csvFile = await alice.get(`${deskUrl}/roster.csv`);
    assert.equal(csvFile.status, 200);
    assert.match(csvFile.headers.get("content-type"), /text\/csv/);
    assert.match(csvFile.html, /"Hana Kim","Mechanic","Aircraft maintenance or preventive maintenance","cleared"/);

    let random = await alice.get(`${deskUrl}?view=random`);
    random = await alice.submit(random, op("draw"));
    assert.match(text(random), /pool of 1/);
    assert.match(text(random), /Selections awaiting a test/);
    assert.match(text(await alice.get(`${deskUrl}?view=dashboard`)), /Random drug test not collected: Hana Kim/);
    assert.match(text(await alice.get(`${deskUrl}?view=audit`)), /enrolled/);
    assert.match(text(await alice.get(`${deskUrl}?view=records`)), /Random selection list, \d{4} Q\d/);

    // Another employer gets a 404; staff are turned away from the desk and the export.
    assert.equal((await bob.get(deskUrl)).status, 404);
    assert.equal((await bob.get(`${deskUrl}/roster.csv`)).status, 404);
    assert.match((await rita.get(deskUrl)).url, /\/review$/);
    assert.equal((await rita.get(`${deskUrl}/roster.csv`)).status, 404);
    assert.match((await anon.get(deskUrl)).url, /\/login$/);

    // Public operator page: states what the desk does not do, and takes access requests.
    const operators = await anon.get("/part-120");
    assert.equal(operators.status, 200);
    assert.match(text(operators), /Act as your designated employer representative\. That role stays with you\./);
    assert.match(text(operators), /Up to 10 covered employees\s*\$99 a month\s*\$1,188/);
    assert.match(text(operators), /11 to 50 covered employees\s*\$249 a month\s*\$2,988/);
    assert.match(text(operators), /No charge during the beta\./);
    assert.match(text(await anon.get("/part-135")), /Up to 10 pilots\s*\$49 a month\s*\$588\s*11 to 25 pilots\s*\$99 a month\s*\$1,188/);
    const asked = await anon.submit(operators, (f) => !!f.querySelector("input[name=email]"), { email: "ops@ridgeback.example" });
    assert.match(text(asked), /Request received/);
    const badAsk = await anon.submit(operators, (f) => !!f.querySelector("input[name=email]"), { email: "nope" });
    assert.match(text(badAsk), /Enter a valid email address/);
  }

  // Part 135 Currency Desk: start, a pilot, entries, the due list, and isolation.
  {
    const op = (name) => (f) => f.querySelector("input[name=op]")?.getAttribute("value") === name;
    const entry = (item) => (f) => op("entry")(f) && f.querySelector("input[name=item]")?.getAttribute("value") === item;
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Pacific/Honolulu" }).format(new Date());
    const deskLink = (await alice.get("/app")).doc.querySelectorAll("a").find((a) => /^\/p135\//.test(a.getAttribute("href") ?? ""));
    assert.ok(deskLink, "Part 135 link missing from the organization page");
    assert.match(text(await alice.get("/")), /Part 135 Currency Desk.*Signed by: your own director of operations or chief pilot/);
    const deskUrl = deskLink.getAttribute("href");
    let desk = await alice.get(deskUrl);
    assert.match(text(desk), /Start tracking/);
    assert.match(desk.headers.get("cache-control"), /no-store/);
    assert.match(text(await alice.submit(desk, op("enroll"), { timeZone: "Mars/Olympus" })), /Time zone is not valid/);
    desk = await alice.submit(desk, op("enroll"), { timeZone: "Pacific/Honolulu" });
    assert.match(text(desk), /No pilots yet/);
    desk = await alice.submit(desk, op("add_pilot"), { name: "Kai Nakamura", seat: "PIC" });
    assert.match(text(desk), /Kai Nakamura\s*Pilot in command\s*Not recorded/);
    assert.match(text(await alice.submit(desk, entry("293b"), { date: "2999-01-01" })), /Date completed cannot be in the future/);
    desk = await alice.submit(desk, entry("293b"), { date: "2020-01-15" });
    assert.match(text(desk), /Due 2021-01-31\s*Overdue/);
    desk = await alice.submit(desk, entry("medical"), { date: today });
    assert.match(text(desk), new RegExp(`Due ${today}\\s*Due in 30 days`));
    desk = await alice.submit(desk, entry("299"), { na: true });
    desk = await alice.submit(desk, op("add_item"), { name: "Hazmat training", months: "24" });
    assert.match(text(desk), /Hazmat training\s*Your own item\s*Every 24 calendar months/);

    // Kai's own page: confirm the aircraft, take the test by private link, certify it, and record a check.
    const pilotUrl = desk.doc.querySelectorAll("a").find((a) => /\/pilots\//.test(a.getAttribute("href") ?? "")).getAttribute("href");
    assert.ok(desk.html.includes("part-135/subpart-G/section-135.293#p-135.293(a)"), "regulation link missing");
    let page = await alice.submit(await alice.get(pilotUrl), op("profile"), { aircraft: "airplane", ifr: "yes" });
    assert.match(text(page), /Airplane · IFR/);
    page = await alice.submit(page, op("create_link"));
    const link = new URL(page.doc.querySelector("input[aria-label='Private link']").getAttribute("value"));
    page = await alice.submit(page, op("assign_test"));
    const kai = new Browser();
    let mine = await kai.get(link.pathname);
    assert.equal(mine.status, 200);
    assert.match(mine.headers.get("cache-control"), /no-store/);
    assert.match(text(mine), /Your test is ready/);
    assert.doesNotMatch(text(mine), /private link|Withdraw/);
    const sheet = await kai.get(mine.doc.querySelectorAll("a").find((a) => /\?test=/.test(a.getAttribute("href") ?? "")).getAttribute("href"));
    // The starter bank lists the right answers on the desk; a pilot's page must not.
    assert.doesNotMatch(sheet.html, /"answer"|Correct:/);
    const bank = new Map([...readFileSync(path.join(root, "src/programs/part-135/questions.ts"), "utf8").matchAll(/text: ("(?:[^"\\]|\\.)*"), choices: \[("(?:[^"\\]|\\.)*")/g)].map((m) => [JSON.parse(m[1]), JSON.parse(m[2])]));
    const answers = {};
    sheet.doc.querySelectorAll("fieldset").forEach((f, n) => {
      const right = bank.get(text({ doc: f.querySelector("p.font-bold") }).trim());
      const label = f.querySelectorAll("label").find((l) => text({ doc: l }).trim() === right);
      assert.ok(label, `no matching answer for question ${n + 1}`);
      answers[`q${n}`] = label.querySelector("input").getAttribute("value");
    });
    mine = await kai.submit(sheet, op("submit_test"), answers);
    assert.match(text(mine), /You passed the written part/);
    mine = await kai.submit(mine, op("submit_credit"), { item: "recurrent", date: today, provider: "part142", givenBy: "Harbor Training Center" });
    assert.match(text(mine), /Recurrent training\s*Waiting for the employer/);
    assert.equal((await kai.get(`${link.pathname}x`)).status, 404);
    assert.equal((await bob.get(pilotUrl)).status, 404);

    assert.match(text(await alice.get(deskUrl)), /Waiting for you.*Knowledge test passed at 100%.*Recurrent training submitted for credit/);
    page = await alice.get(pilotUrl);
    const attest = { checkPilot: "Cam Pike", certificate: "1234567", attested: true };
    assert.match(text(await alice.submit(page, op("certify_test"), attest)), /was covered/);
    const covered = { cover_1: "both", cover_2: "oral", cover_3: "oral", cover_4: "written", cover_5: "written", cover_6: "written", cover_7: "written", cover_8: "none" };
    page = await alice.submit(page, op("certify_test"), { ...attest, ...covered });
    assert.match(text(page), /Knowledge test\s*Certified, 100%/);
    page = await alice.submit(page, op("decide_credit"), { decidedBy: "Alice", confirmed: true });
    assert.match(text(page), /Recurrent training\s*Credited/);
    const line = (f) => op("record_check")(f) && f.querySelector("input[name=item]")?.getAttribute("value") === "293b";
    page = await alice.submit(page, line, { ...attest, aircraft: "Cessna 208B", mark_ground: "S", mark_takeoff: "S", mark_flight: "S", mark_landing: "S", mark_emergency: "S", result: "pass" });
    assert.match(text(page), /Competency check\s*Passed/);
    const record = await alice.get(page.doc.querySelectorAll("a").find((a) => /\?record=/.test(a.getAttribute("href") ?? "")).getAttribute("href"));
    assert.match(text(record), /Cam Pike, certificate 1234567/);
    // Put the old competency check back for the due-list checks below.
    desk = await alice.submit(await alice.get(deskUrl), entry("293b"), { date: "2020-01-15", due: "" });

    const csvFile = await alice.get(`${deskUrl}/due-list.csv`);
    assert.equal(csvFile.status, 200);
    assert.match(csvFile.headers.get("content-type"), /text\/csv/);
    assert.match(csvFile.html, /"Kai Nakamura",PIC,"Competency check","§135\.293\(b\)","Overdue",2021-01-31,2021-02-28/);

    desk = await alice.submit(desk, op("archive_pilot"));
    assert.match(text(desk), /Kai Nakamura archived \d{4}-\d{2}-\d{2}/);
    assert.match(text(desk), /Nothing with a due date yet/);
    desk = await alice.submit(desk, op("restore_pilot"));
    assert.match(text(desk), /Due 2021-01-31\s*Overdue/);

    // Another operator and staff who are not members get a 404; a signed-out visitor is sent to sign in.
    assert.equal((await bob.get(deskUrl)).status, 404);
    assert.equal((await bob.get(`${deskUrl}/due-list.csv`)).status, 404);
    assert.equal((await rita.get(deskUrl)).status, 404);
    assert.equal((await rita.get(`${deskUrl}/due-list.csv`)).status, 404);
    assert.match((await anon.get(deskUrl)).url, /\/login$/);
  }

  await desks(alice, bob, rita);
  await trials(alice, rita);
  await previews();
  await payments();
  await funnel(rita);
  await openToThePublic();
  console.log("E2E passed");
}

/** Both desks used with no account, then saved to an organization. */
async function trials(alice, rita) {
  const op = (name) => (f) => f.querySelector("input[name=op]")?.getAttribute("value") === name;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Pacific/Honolulu" }).format(new Date());
  const openForm = (f) => !!f.querySelector("select[name=timeZone]");
  const saveForm = (f) => !!f.querySelector("input[name=newOrganization]");

  const v = new Browser();
  // No trial yet: the desk and save addresses lead back to the product page.
  for (const p of ["/part-120/desk", "/part-120/save"]) assert.match((await v.get(p)).url, /\/part-120$/);
  const front = await v.get("/part-120");
  // With "no-referrer" a browser posts "Origin: null" and Next.js refuses the form; this client sends no Origin at all.
  assert.equal(front.headers.get("referrer-policy"), "same-origin");
  assert.match(text(await v.submit(front, openForm, { company: "Trial Air LLC", operation: "part135", timeZone: "Mars/Olympus" })), /Time zone is not valid/);
  assert.match(text(await v.submit(front, openForm, { company: " ", operation: "part135", timeZone: "Pacific/Honolulu" })), /Company is required/);
  let desk = await v.submit(front, openForm, { company: "Trial Air LLC", operation: "part135", timeZone: "Pacific/Honolulu" });
  assert.match(desk.url, /\/part-120\/desk\?view=roster$/);
  assert.match(text(desk), /Trial desk, no account/);
  assert.match(desk.headers.get("cache-control"), /no-store/);
  assert.match(text(desk), /Trial Air LLC · /);
  desk = await v.submit(desk, op("company"), { company: "Trial Airways LLC" });
  assert.match(text(desk), /Trial Airways LLC · /);
  desk = await v.submit(desk, op("company"), { company: "Trial Air LLC" });
  assert.match(desk.url, /view=roster$/);

  // Company details can be entered by hand whether or not the FAA list could be read.
  desk = await v.submit(desk, op("company_details"), { certificate: "TRLX", parts: "135", office: "WP13", aircraft: "2 CE-208-B" });
  assert.match(text(desk), /Company details\s*:\s*certificate TRLX · part 135 · FAA office WP13/);

  // The real gate, on real rules, before any login.
  desk = await v.submit(desk, op("add_person"), { name: "Trial Tanaka", title: "Mechanic", functions: "maintenance" });
  assert.match(text(desk), /Blocked from safety-sensitive duty\. Pre-employment drug test not ordered/);
  assert.match(text(await v.submit(desk, op("assign_duty"))), /Duty assignment blocked/);
  desk = await v.submit(desk, op("order_test"));
  desk = await v.submit(desk, op("result"), { result: "negative", collectedOn: today, verifiedOn: today });
  desk = await v.submit(desk, op("consent"), { on: today });
  desk = await v.submit(desk, op("asked"), { on: today });
  desk = await v.submit(desk, op("no_prior_dot"));
  desk = await v.submit(desk, op("assign_duty"));
  assert.match(text(desk), /On duty/);
  const random = await v.submit(await v.get("/part-120/desk?view=random"), op("draw"));
  assert.match(text(random), /practice draw/);
  assert.match(text(random), /pool of 1/);
  await v.submit(await v.get("/part-120/desk?view=contractors"), op("add_contractor"), { name: "Fuel Co", work: "Fueling" });
  for (const view of ["dashboard", "events", "records", "audit", "mis"]) assert.equal((await v.get(`/part-120/desk?view=${view}`)).status, 200, view);
  // Enrollment, the filing, and the export need an account, even when the form is forged.
  const mis = await v.get("/part-120/desk?view=mis");
  assert.ok(!mis.doc.querySelectorAll("form").some(op("mis_file")), "a trial can record a filing");
  assert.match(text(await v.submit(mis, op("mis_notice"), { op: "mis_file", year: "2025", filedOn: today, certifiedBy: "X" })), /Save the desk to your organization/);
  assert.equal((await v.get("/p120/trial/roster.csv")).status, 404);

  // Only the browser that opened the trial can reach it.
  assert.match((await new Browser().get("/part-120/desk")).url, /\/part-120$/);
  const save = await v.get("/part-120/save");
  assert.match(text(save), /Create an account to save it/);
  assert.match(text(save), /by invitation/);
  assert.match(text(save), /From \$99 a month for up to 10 covered employees\..*No charge during the beta\./);

  // Signing in is the first time an account is needed; the trial is waiting.
  v.jar.set("ec_session", alice.jar.get("ec_session"));
  assert.match(text(await v.get("/app")), /Your trial Part 120 Compliance Desk is not saved yet/);
  let form = await v.get("/part-120/save");
  // The company entered on the desk is already filled in, as a new organization.
  assert.equal(form.doc.querySelector("input[name=newOrganization]").getAttribute("value"), "Trial Air LLC");
  const answers = { organization: "new", registrationKind: "a449", registrationRef: "A449 / TRL", signerName: "Alice Akana", signerTitle: "Director of Operations" };
  assert.match(text(await v.submit(form, saveForm, { ...answers, accept: false })), /Accept the terms/);
  assert.doesNotMatch(text(await v.get("/app")), /Trial Air LLC/, "an organization was created by a refused save");
  const saved = await v.submit(form, saveForm, { ...answers, accept: true });
  assert.match(saved.url, /\/p120\/[0-9a-f-]{36}$/);
  assert.match(text(saved), /Trial Air LLC/);
  assert.doesNotMatch(text(saved), /Trial desk, no account/);
  assert.match(text(saved), /certificate TRLX/, "company details were not saved with the desk");
  assert.match(text(await v.submit(saved, op("company_details"), { certificate: "TRLY" })), /certificate TRLY · part 135/);
  const roster = text(await v.get(`${saved.url}?view=roster`));
  assert.match(roster, /Trial Tanaka.*On duty/);
  assert.match(text(await v.get(`${saved.url}?view=contractors`)), /Fuel Co/);
  assert.match(text(await v.get(`${saved.url}?view=random`)), /No draws yet/); // the practice draw was left behind
  assert.ok(!v.jar.has("ec_trial_part-120"), "trial cookie kept after saving");
  assert.match((await v.get("/part-120/desk")).url, /\/part-120$/);

  // Part 135, saved to the organization just created.
  let currency = await v.submit(await v.get("/part-135"), openForm, { company: "Trial Air LLC", timeZone: "Pacific/Honolulu" });
  assert.match(currency.url, /\/part-135\/desk$/);
  currency = await v.submit(currency, op("add_pilot"), { name: "Trial Pilot", seat: "PIC" });
  currency = await v.submit(currency, (f) => op("entry")(f) && f.querySelector("input[name=item]")?.getAttribute("value") === "293b", { date: "2020-01-15" });
  assert.match(text(currency), /Due 2021-01-31\s*Overdue/);
  form = await v.get("/part-135/save");
  // The company now matches an organization, so that one is preselected.
  assert.equal(form.doc.querySelector("select[name=organization] option[selected]").getAttribute("value"), saved.url.split("/").pop());
  const kept = await v.submit(form, saveForm, { organization: saved.url.split("/").pop(), newOrganization: "" });
  assert.match(kept.url, /\/p135\/[0-9a-f-]{36}$/);
  assert.match(text(kept), /Trial Air LLC.*Trial Pilot.*Due 2021-01-31/);

  // Staff may look around a trial, which holds no employer's records, but cannot save one.
  const staff = new Browser();
  staff.jar.set("ec_session", rita.jar.get("ec_session"));
  await staff.submit(await staff.get("/part-120"), openForm, { company: "Trial Air LLC", operation: "part135", timeZone: "Pacific/Honolulu" });
  assert.match(text(await staff.get("/part-120/save")), /Staff accounts cannot own a client organization/);
}

/**
 * Desks built from a definition: off unless named, a public page that says what was checked, an
 * organization's desk with signed completions, a written test taken by private link and scored on
 * the server, and isolation.
 */
async function desks(alice, bob, rita) {
  const anon = new Browser();
  const op = (name) => (f) => f.querySelector("input[name=op]")?.getAttribute("value") === name;
  const on = (name, field, key) => (f) => op(name)(f) && f.querySelector(`input[name=${field}]`)?.getAttribute("value") === key;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Pacific/Honolulu" }).format(new Date());

  // A desk is offered only when DESKS_ENABLED names it. Any other one-word address is not found.
  assert.equal((await anon.get("/driver-files")).status, 404);
  assert.equal((await anon.get("/driver-files/desk")).status, 404);
  assert.equal((await anon.get("/no-such-page")).status, 404);
  assert.doesNotMatch(text(await anon.get("/")), /Driver File Desk/);
  assert.match(text(await anon.get("/")), /Dental and Medical Office Desk/);

  // The public page: the price, what the desk does not do, and which rules were read.
  const pub = await anon.get("/office-safety");
  assert.equal(pub.status, 200);
  assert.match(text(pub), /For dental and medical offices.*beta\s*Dental and Medical Office Desk/);
  assert.match(text(pub), /Up to 15 staff\s*\$50 a month\s*\$600\s*16 to 50 staff\s*\$120 a month\s*\$1,440/);
  assert.match(text(pub), /One flat price per office\. No setup fee\./);
  assert.match(text(pub), /No charge during the beta\./);
  assert.match(text(pub), /Conduct your bloodborne pathogens session/);
  assert.match(text(pub), /Rule read December 2026/);
  assert.match(text(pub), /Our staff have no access to it/);
  assert.ok(pub.html.includes("https://www.ecfr.gov/current/title-29/section-1910.1030"), "rule link missing");
  assert.match(text(await anon.get("/tank-inspections")), /Not checked at its source/);
  // The demand-test page points to the desk while it is switched on.
  assert.ok((await anon.get("/fuel-tanks")).doc.querySelector('a[href="/tank-inspections"]'), "/fuel-tanks does not link to the Fuel Tank Desk");
  const asked = await anon.submit(pub, (f) => !!f.querySelector("input[name=email]") && !f.querySelector("input[name=company]"), { email: "office@hilodental.example" });
  assert.match(text(asked), /Request received/);
  const robots = await (await anon.request("/robots.txt")).text();
  assert.match(robots, /Disallow: \/d\//);
  assert.match(robots, /Disallow: \/t\//);

  // The organization's desk: start it, and record a completion signed by the person the rule names.
  const deskLink = (await alice.get("/app")).doc.querySelectorAll("a").find((a) => /^\/d\/office-safety\//.test(a.getAttribute("href") ?? ""));
  assert.ok(deskLink, "desk link missing from the organization page");
  const deskUrl = deskLink.getAttribute("href");
  let desk = await alice.get(deskUrl);
  assert.match(text(desk), /Start this desk/);
  assert.match(desk.headers.get("cache-control"), /no-store/);
  desk = await alice.submit(desk, op("enroll"), { timeZone: "Pacific/Honolulu" });
  assert.match(text(desk), /The organization.*Review and update the Exposure Control Plan.*Not recorded/);
  const plan = on("complete", "duty", "exposure-plan");
  assert.match(text(await alice.submit(desk, plan, { date: today, by: "Dr. Mia Tanaka", title: "Dentist", attested: false })), /The signer must confirm the statement/);
  assert.match(text(await alice.submit(desk, plan, { date: "2999-01-01", by: "Dr. Mia Tanaka", title: "Dentist", attested: true })), /Date completed cannot be in the future/);
  desk = await alice.submit(desk, plan, { date: today, by: "Dr. Mia Tanaka", title: "Dentist", attested: true, note: "Added the new sterilizer" });
  assert.match(text(desk), new RegExp(`Last recorded ${today} by Dr\\. Mia Tanaka, Dentist`));
  assert.match(text(desk), /Review and update the Exposure Control Plan\s*29 CFR 1910\.1030\(c\)\(1\)\(iv\)\s*Due \d{4}-\d{2}-\d{2}\s*Current/);
  // Identity numbers are refused, not stored.
  assert.match(text(await alice.submit(desk, on("complete", "duty", "risk-analysis"), { date: today, by: "Alice", note: "SSN 123-45-6789 on file" })), /Social Security number/);
  // A deadline of the office's own.
  desk = await alice.submit(desk, op("add_item"), { name: "X-ray machine registration", due: "2999-03-01", months: "24" });
  assert.match(text(desk), /X-ray machine registration\s*Your own deadline\s*Due 2999-03-01\s*Current/);

  // A person, a written test, and their private link.
  desk = await alice.submit(desk, op("add"), { name: "Ana Reyes", detail: "Hygienist" });
  assert.match(text(desk), /Ana Reyes\s*Hygienist\s*Not recorded/);
  desk = await alice.submit(desk, on("assign_test", "course", "bloodborne-pathogens"), { passMark: "80" });
  assert.match(text(desk), /Waiting for the test-taker/);
  desk = await alice.submit(desk, op("create_link"));
  const link = new URL(desk.doc.querySelector("input[aria-label='Private link']").getAttribute("value"));
  assert.match(link.pathname, /^\/t\//);

  const ana = new Browser();
  let mine = await ana.get(link.pathname);
  assert.equal(mine.status, 200);
  assert.match(mine.headers.get("cache-control"), /no-store/);
  assert.match(mine.html, /<meta name="robots" content="noindex, nofollow"/);
  // The address is the credential: it must never reach another site, and the form must still post.
  assert.equal(mine.headers.get("referrer-policy"), "same-origin");
  assert.doesNotMatch(mine.html, /name="referrer"/);
  assert.ok(!mine.doc.querySelectorAll("a").some((a) => /^https?:/.test(a.getAttribute("href") ?? "")), "a test-taker's page links to another site");
  assert.match(text(mine), /Ana Reyes.*Tests waiting for you.*Bloodborne pathogens.*10 questions · 80% to pass/);
  // Her page carries her own tests only: no signer, no duty, no note, no export, and no way into the desk.
  assert.doesNotMatch(mine.html, /Mia Tanaka|Exposure Control Plan|sterilizer|due-list|X-ray|\/d\/office-safety/);
  const sheet = await ana.get(mine.doc.querySelectorAll("a").find((a) => /\?test=/.test(a.getAttribute("href") ?? "")).getAttribute("href"));
  // The desk lists the right answers for the office; the test-taker's page must not hold them anywhere.
  const source = readFileSync(path.join(root, "src/programs/desks/definitions/office-safety.ts"), "utf8");
  const bank = new Map([...source.matchAll(/q\("[a-z]+-\d+", ("(?:[^"\\]|\\.)*"), \[("(?:[^"\\]|\\.)*"), .*?\], ("(?:[^"\\]|\\.)*")/g)].map((m) => [JSON.parse(m[1]), { right: JSON.parse(m[2]), why: JSON.parse(m[3]) }]));
  assert.ok(bank.size >= 22, "starter questions were not read from the definition");
  assert.doesNotMatch(sheet.html, /"answer"|Correct answer/);
  const answers = {};
  sheet.doc.querySelectorAll("fieldset").forEach((f, n) => {
    const known = bank.get(text({ doc: f.querySelector("p.font-bold") }).trim());
    assert.ok(known, `question ${n + 1} is not in the starter bank`);
    assert.ok(!sheet.html.includes(known.why), `the explanation for question ${n + 1} is in the page`);
    const label = f.querySelectorAll("label").find((l) => text({ doc: l }).trim() === known.right);
    assert.ok(label, `no matching answer for question ${n + 1}`);
    answers[`q${n}`] = label.querySelector("input").getAttribute("value");
  });
  assert.equal(Object.keys(answers).length, 10);
  const testForm = (f) => !!f.querySelector("input[name=token]");
  assert.match(text(await ana.submit(sheet, testForm, { ...answers, statement: false })), /Confirm that you are the person named and answered the questions yourself/);
  // One wrong answer: the score is worked out on the server, and the missed question is shown only afterward.
  const first = sheet.doc.querySelector("fieldset");
  const wrong = first.querySelectorAll("input").map((i) => i.getAttribute("value")).find((v) => v !== answers.q0);
  mine = await ana.submit(sheet, testForm, { ...answers, q0: wrong, statement: true });
  assert.match(text(mine), /Bloodborne pathogens\s*Submitted \S+ · 90% \(pass mark 80%\)\s*Passed, waiting to be certified/);
  assert.match(text(mine), /You answered.*Correct answer/);
  assert.match(text(mine), /No test is waiting/);
  // It is submitted once: the same form posted again is refused.
  assert.match(text(await ana.submit(sheet, testForm, { ...answers, statement: true })), /already submitted/);
  assert.equal((await ana.get(`${link.pathname}x`)).status, 404);
  const dead = await ana.get("/t/not-a-link");
  assert.equal(dead.status, 404);
  // A dead link says what to do next instead of a bare "not found".
  assert.match(text(dead), /This link does not open a test page.*Ask the person who gave it to you for a new one/);

  // The person the rule names certifies it, and only then does the training count.
  desk = await alice.get(deskUrl);
  assert.match(text(desk), /Waiting for you\s*Bloodborne pathogens test passed at 90%, to be certified\s*Ana Reyes/);
  assert.match(text(await alice.submit(desk, op("certify_test"), { by: "Ana Reyes", title: "Hygienist", date: today, attested: true })), /cannot certify their own/);
  desk = await alice.submit(desk, op("certify_test"), { by: "Dr. Mia Tanaka", title: "Dentist", date: today, attested: true });
  assert.match(text(desk), new RegExp(`Last completed ${today}, certified by Dr\\. Mia Tanaka, Dentist`));
  assert.doesNotMatch(text(desk), /Waiting for you/);
  assert.match(text(await ana.get(link.pathname)), new RegExp(`Certified on ${today}`));

  const csvFile = await alice.get(`${deskUrl}/due-list.csv`);
  assert.equal(csvFile.status, 200);
  assert.match(csvFile.headers.get("content-type"), /text\/csv/);
  assert.match(csvFile.html, /Organization,Review and update the Exposure Control Plan,29 CFR 1910\.1030\(c\)\(1\)\(iv\),\d{4}-\d{2}-\d{2},Current,/);
  assert.match(csvFile.html, /Ana Reyes,Bloodborne pathogens,/);
  assert.doesNotMatch(csvFile.html, /Mia Tanaka|sterilizer/);

  // Turning the link off ends it. Another client and staff get a 404; a signed-out visitor is sent to sign in.
  desk = await alice.submit(desk, op("revoke_link"));
  assert.equal((await ana.get(link.pathname)).status, 404);
  for (const who of [bob, rita]) {
    assert.equal((await who.get(deskUrl)).status, 404);
    assert.equal((await who.get(`${deskUrl}/due-list.csv`)).status, 404);
  }
  assert.match((await anon.get(deskUrl)).url, /\/login$/);
  assert.equal((await anon.get(`${deskUrl}/due-list.csv`)).status, 404);

  // A trial desk with no account: a site, a signed walkthrough, a test taken on this device, then saved to an organization.
  const v = new Browser();
  const openForm = (f) => !!f.querySelector("select[name=timeZone]");
  let trial = await v.submit(await v.get("/tank-inspections"), openForm, { company: "Kona Fuel LLC", timeZone: "Pacific/Honolulu" });
  assert.match(trial.url, /\/tank-inspections\/desk$/);
  assert.match(text(trial), /Trial desk, no account/);
  assert.match(trial.headers.get("cache-control"), /no-store/);
  trial = await v.submit(trial, on("add", "kind", "unit"), { name: "Kailua station", detail: "Palani Rd" });
  trial = await v.submit(trial, on("complete", "duty", "walk-30"), { date: today, by: "Sam Kealoha", title: "Class B operator", attested: true });
  assert.match(text(trial), /30-day walkthrough: spill prevention and release detection equipment\s*40 CFR 280\.36\(a\)\(1\)\(i\)\s*Due \d{4}-\d{2}-\d{2}\s*Due in 30 days/);
  trial = await v.submit(trial, on("add", "kind", "person"), { name: "Lei Cashier" });
  trial = await v.submit(trial, on("assign_test", "course", "class-c"), { passMark: "80" });
  assert.match(text(trial), /Save this desk to your organization to give Lei Cashier a private link/);
  const onDevice = await v.get(trial.doc.querySelectorAll("a").find((a) => /\?take=/.test(a.getAttribute("href") ?? "")).getAttribute("href"));
  assert.match(text(onDevice), /Class C operator test.*8 questions\. You need 80% to pass/);
  assert.doesNotMatch(onDevice.html, /Sam Kealoha|Kailua station/);
  const guesses = Object.fromEntries(onDevice.doc.querySelectorAll("fieldset").map((_, n) => [`q${n}`, "0"]));
  trial = await v.submit(onDevice, op("submit_test"), { ...guesses, statement: true });
  // The test-taker lands on their own result, with what they missed, and not on the desk.
  assert.match(trial.url, /\/tank-inspections\/desk\?take=/);
  assert.match(text(trial), /You answered.*Correct answer/);
  assert.doesNotMatch(trial.html, /Sam Kealoha|Kailua station/);
  // Nothing recorded yet is on the due list too, without a date.
  const board = await v.get("/tank-inspections/desk");
  assert.match(text(board), /Due next.*No date yet\s*Not recorded/);
  assert.match((await new Browser().get("/tank-inspections/desk")).url, /\/tank-inspections$/);
  assert.match(text(await v.get("/tank-inspections/save")), /Create an account to save it/);
  v.jar.set("ec_session", alice.jar.get("ec_session"));
  assert.match(text(await v.get("/app")), /Your trial Fuel Tank Desk is not saved yet/);
  const form = await v.get("/tank-inspections/save");
  assert.equal(form.doc.querySelector("input[name=newOrganization]").getAttribute("value"), "Kona Fuel LLC");
  const saved = await v.submit(form, (f) => !!f.querySelector("input[name=newOrganization]"), { organization: "new" });
  assert.match(saved.url, /\/d\/tank-inspections\/[0-9a-f-]{36}$/);
  assert.match(text(saved), /Kona Fuel LLC.*Kailua station.*Lei Cashier/);
  assert.doesNotMatch(text(saved), /Trial desk, no account/);
  assert.ok(!v.jar.has("ec_trial_tank-inspections"), "trial cookie kept after saving");
  assert.equal((await bob.get(saved.url)).status, 404);
}

/** Form 990 and Books read a trial balance with no account, and publish no prices before launch. */
async function previews() {
  const v = new Browser();
  const upload = (f) => !!f.querySelector("input[type=file]");
  const file = { file: { name: "tb.csv", content: fixture("tb-990.csv") } };
  const page = await v.get("/form-990");
  assert.match(text(await v.submit(page, upload, {}, { file: { name: "x.csv", content: "nonsense" } })), /Show my numbers/);
  const result = text(await v.submit(page, upload, {}, file));
  assert.match(result, /Which return you file\s*Form\s*990/);
  assert.match(result, /Statement of Financial Position/);
  assert.match(result, /could not be classified/);
  assert.match(result, /not taking this work yet/);
  assert.doesNotMatch(result, /\$1,950/);
  const books = text(await v.submit(await v.get("/books"), upload, {}, file));
  assert.match(books, /Statement of Activities/);
  assert.doesNotMatch(books, /Which return you file/);
}

/** A one-time offer ordered and paid with no account, through the stand-in for Easier Pay. */
async function payments() {
  const sign = (body, secret = PAY_SECRET, t = Math.floor(Date.now() / 1000)) => `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${body}`).digest("hex")}`;
  /** Easier Pay forwarding an event to the site. */
  const deliver = (body, signature) =>
    new Browser().request("/api/easier", { method: "POST", body, headers: { "content-type": "application/json", ...(signature ? { "x-easier-signature": signature } : {}) } });
  const paidEvent = (c, amount = c.amountCents) =>
    JSON.stringify({
      id: `dlv_${c.id}`,
      source: "pay",
      type: "checkout.session.completed",
      created: new Date().toISOString(),
      data: { id: `evt_${c.id}`, type: "checkout.session.completed", data: { object: { id: c.id, payment_status: "paid", amount_total: amount, metadata: { project_id: "prj_e2e", reference: c.reference } } } },
    });
  const orderForm = (f) => !!f.querySelector("input[name=headcount]");
  const payForm = (f) => !!f.querySelector("input[name=token]") && /Pay \$299/.test(f.text);
  const page = (id) => `http://localhost:${PAY_PORT}/checkout/${id}`;

  // The offer's page is public, unlisted, and the only offer.
  const buyer = new Browser();
  buyer.address = "198.51.100.30";
  const offer = await buyer.get("/pay/part-135-review");
  assert.equal(offer.status, 200);
  assert.match(text(offer), /For operators under 14 CFR part 135\s*Part 135 pilot records review/);
  assert.match(text(offer), /\$299\s*One time, for up to 10 pilots\. No subscription and nothing to install\./);
  assert.match(text(offer), /Continue to payment: \$299/);
  assert.match(offer.html, /<meta name="robots" content="noindex"/);
  assert.equal((await buyer.get("/pay/anything-else")).status, 404);
  assert.equal((await buyer.get("/pay/order")).status, 404);
  for (const p of ["/", "/part-135"]) assert.ok(!(await buyer.get(p)).doc.querySelector('a[href^="/pay"]'), `${p} links to an order page`);

  // The server checks the form again: nothing is opened for more pilots than the price covers.
  const who = { company: "Example Air LLC", name: "Pat Example", email: "Ops@ExampleAir.example" };
  const refused = await buyer.submit(offer, orderForm, { ...who, headcount: "11" });
  assert.match(refused.url, /\/pay\/part-135-review\?error=/);
  assert.match(text(refused), /This price covers up to 10 pilots\. For more, ask us for a quote/);
  assert.equal(payStack.checkouts.length, 0);

  // Ordering opens a payment page for the offer's price and sends the buyer to it.
  const sent = await buyer.submit(offer, orderForm, { ...who, headcount: "6" });
  assert.equal(sent.url, page("cs_test_1"));
  assert.match(text(sent), /Stand-in payment page/);
  const [first] = payStack.checkouts;
  assert.equal(first.amountCents, 29900);
  assert.equal(first.description, "Part 135 pilot records review for Example Air LLC");
  assert.equal(first.customerEmail, "ops@exampleair.example");
  assert.match(first.reference, /^[0-9a-f-]{36}$/);
  assert.match(first.successUrl, new RegExp(`^${BASE}/pay/order/[\\w-]{43}\\?returned=1$`));
  assert.equal(first.cancelUrl, first.successUrl.replace("returned=1", "cancelled=1"));

  // The buyer backs out of the payment page: not charged, order kept, and a way to pay.
  const left = await buyer.get(first.cancelUrl);
  assert.match(text(left), /Payment not finished\s*You have not been charged\./);
  assert.match(text(left), /Example Air LLC.*Number of pilots\s*6.*Pat Example, ops@exampleair\.example.*Price\s*\$299/);
  assert.match(left.headers.get("cache-control"), /no-store/);
  const again = await buyer.submit(left, payForm);
  assert.equal(again.url, page("cs_test_2"));
  const second = payStack.checkouts[1];
  assert.equal(second.reference, first.reference);
  assert.equal(second.successUrl, first.successUrl);

  // Back from the payment page before the payment is confirmed: the page waits and reloads itself, for a minute.
  const waiting = await buyer.get(second.successUrl);
  assert.match(text(waiting), /Confirming your payment/);
  assert.match(waiting.html, /<meta http-equiv="refresh" content="5;url=\/pay\/order\/[\w-]{43}\?returned=2"/);
  assert.ok(!waiting.doc.querySelectorAll("form").some(payForm), "a second payment is offered while the first is being confirmed");
  const gaveUp = await buyer.get(second.successUrl.replace("returned=1", "returned=12"));
  assert.match(text(gaveUp), /Payment not confirmed yet.*If you paid, do not pay again/);
  assert.doesNotMatch(gaveUp.html, /http-equiv="refresh"/);

  // Only an event signed with the site's secret, for the order's own amount, marks it paid.
  const body = paidEvent(second);
  assert.equal((await deliver(body, sign(body, "forged-secret"))).status, 400);
  assert.equal((await deliver(body)).status, 400);
  assert.equal((await deliver(body, sign(body, PAY_SECRET, Math.floor(Date.now() / 1000) - 3600))).status, 400);
  const cheap = paidEvent(second, 100);
  let answer = await deliver(cheap, sign(cheap));
  assert.equal(answer.status, 200);
  assert.deepEqual(await answer.json(), { ignored: "amount does not match the order" });
  assert.match(text(await buyer.get(second.successUrl)), /Confirming your payment/);
  answer = await deliver(body, sign(body));
  assert.equal(answer.status, 200);
  assert.deepEqual(await answer.json(), { paid: second.reference });
  assert.deepEqual(await (await deliver(body, sign(body))).json(), { paid: second.reference }); // sent twice

  // The receipt, and what to send next.
  const receipt = await buyer.get(second.successUrl);
  assert.match(text(receipt), /Payment received\s*Thank you\. We received \$299 for Example Air LLC\./);
  assert.match(text(receipt), /Order\s*[0-9A-F]{8}.*Paid\s*\$299\s*Date\s*\w+ \d{1,2}, \d{4} \(UTC\)/);
  assert.match(text(receipt), /Send us a list with each pilot's initials.*Send the list to hello@easier\.company and quote order [0-9A-F]{8}\./);
  assert.ok(!receipt.doc.querySelectorAll("form").some(payForm), "a paid order can be paid again");
  assert.match(text(await buyer.get(first.cancelUrl)), /Payment received/);

  // When the event never arrives, the order's page finds the payment by asking Easier Pay.
  const other = new Browser();
  other.address = "198.51.100.31";
  await other.submit(await other.get("/pay/part-135-review"), orderForm, { company: "Sample Charters", name: "Sam Example", email: "sam@samplecharters.example", headcount: "3" });
  const third = payStack.checkouts[2];
  assert.match(text(await other.get(third.successUrl)), /Confirming your payment/);
  payStack.paid.add(third.reference);
  assert.match(text(await other.get(third.successUrl)), /Payment received\s*Thank you\. We received \$299 for Sample Charters\./);

  // An order nobody pays, and addresses that are not an order.
  await other.submit(await other.get("/pay/part-135-review"), orderForm, { company: "Never Paid Air", name: "Nan Example", email: "nan@neverpaid.example", headcount: "10" });
  assert.equal((await other.get("/pay/order/not-a-token")).status, 404);
  assert.equal((await other.get(`/pay/order/${first.reference}`)).status, 404);

  // The admin sees every order and who to write to.
  const { b: ada } = await signIn("ada@easier.company");
  const admin = await ada.get("/admin");
  assert.match(text(admin), /Online payments\s*Ready\s*Easier Pay is connected/);
  assert.match(text(admin), /Online payments\s*2 paid, \$598\.00/);
  assert.match(text(admin), /Part 135 pilot records review, 6 pilots\s*Example Air LLC\s*Pat Example, ops@exampleair\.example\s*\$299\.00\s*Paid \d{4}-\d{2}-\d{2}/);
  assert.match(text(admin), /Never Paid Air\s*Nan Example, nan@neverpaid\.example\s*\$299\.00\s*Not paid/);
}

/** /admin follows visitors through to the paid invoice. The steps above produced the later counts. */
async function funnel(rita) {
  const post = (b, body, headers = {}) => b.request("/count", { method: "POST", body, headers });
  const visitor = new Browser();
  visitor.address = "198.51.100.20";
  for (let i = 0; i < 2; i++) assert.equal((await post(visitor, "form-990 visit")).status, 204);
  for (const bad of ["payroll visit", "form-990 paid", "form-990 visit x", ""]) assert.equal((await post(visitor, bad)).status, 400, bad);
  assert.equal((await post(visitor, "books visit", { "sec-fetch-site": "cross-site" })).status, 400);
  assert.equal((await post(rita, "books visit")).status, 204); // accepted, not counted: staff

  // Fuel tank demand test: the self-check and the request work without JavaScript, and /admin shows both.
  const owner = new Browser();
  owner.address = "198.51.100.21";
  const tanks = await owner.get("/fuel-tanks");
  assert.match(text(tanks), /This service is not available yet/);
  const radios = tanks.doc.querySelectorAll("input[type=radio]").map((r) => r.getAttribute("name"));
  const answers = Object.fromEntries(radios.map((n) => [n, "yes"]));
  const check = (f) => !!f.querySelector("input[type=radio]");
  assert.match(text(await owner.submit(tanks, check, { ...answers, overfill: "no", corrosion: "na" })), /8 of 9 in place.*Needs attention.*overfill/);
  const { overfill: _, ...partial } = answers;
  assert.match(text(await owner.submit(tanks, check, partial)), /Answer every question to see your result\. 1 left\./);
  const asked = await owner.submit(tanks, (f) => !!f.querySelector("input[name=email]"), { email: "owner@station.example" });
  assert.match(text(asked), /Request received/);

  const { b: ada } = await signIn("ada@easier.company");
  const page = await ada.get("/admin?days=7");
  const counts = (title) => {
    const table = page.doc.querySelectorAll("table").find((t) => t.querySelector("th")?.text === title);
    assert.ok(table, `no funnel for ${title}`);
    return table.querySelectorAll("tbody tr").map((r) => Number(r.querySelectorAll("td")[1].text));
  };
  assert.deepEqual(counts("Form 990 preparation"), [1, 1, 1, 1, 1, 1, 1]);
  assert.equal(counts("Monthly close")[0], 0, "a staff visit was counted");
  const [, tried, , saved] = counts("Part 120 Compliance Desk");
  assert.ok(tried >= 1 && saved >= 1, "trial desk or saved desk not counted");
  assert.match(text(page), /this desk is not billed yet/);
  assert.deepEqual(counts("Fuel tank page (demand test)").slice(1), [1, 1]);
  assert.match(text(page), /Fuel tank requests.*owner@station\.example/);
}

/** Second phase: the same database with SITE_ACCESS=open and no preparer of record named. */
async function openToThePublic() {
  process.kill(-server.pid, "SIGKILL");
  await sleep(500);
  log = "";
  server = start({ SITE_ACCESS: "open", PREPARER_OF_RECORD: "", ACCESS_EMAILS: "", EASIER_TOKEN: "" });
  await ready();
  const signupForm = (f) => !!f.querySelector("input[name=name]") && !!f.querySelector("input[name=confirm]");

  // The public page replaces the teaser: prices, what is open, and a way in.
  const anon = new Browser();
  const home = await anon.get("/");
  assert.equal(home.status, 200);
  assert.doesNotMatch(text(home), /Coming soon/);
  assert.match(text(home), /Form 990-EZ \$[\d,]+/);
  assert.match(text(home), /Form 990 preparation.*Opening soon\. We take engagements once the licensed professional who signs the work is named\./);
  assert.match(text(home), /Part 120 Compliance Desk.*Beta\. Signed by:/);
  assert.match(text(home), /From \$99 a month for up to 10 covered employees\..*From \$49 a month for up to 10 pilots\./);
  assert.ok(home.doc.querySelector('a.btn[href="/signup"]'), "no create-account button on the public page");
  assert.ok(home.doc.querySelector('a[href="/part-120"]'), "Part 120 page not linked");
  for (const el of home.doc.querySelectorAll(".btn")) assert.ok(el.getAttribute("href") || el.tagName === "BUTTON", "inert .btn");
  assert.equal((await anon.get("/labor-pledge")).status, 200);
  assert.match((await anon.get("/labor-pledge")).url, /\/labor-pledge$/);
  for (const p of ["/app", "/review", "/admin"]) assert.match((await anon.get(p)).url, /\/login$/, `${p} is not gated`);
  assert.doesNotMatch(text(await anon.get("/signup")), /Invitation only/);
  assert.doesNotMatch(text(await anon.get("/login")), /Invitation only/);
  assert.match(text(await anon.submit(home, (f) => !!f.querySelector("select[name=kind]"), { email: "later@shop.com", kind: "small_business" })), /You're on the list/);
  const operators = await anon.get("/part-120");
  assert.doesNotMatch(text(operators), /Request an account/);
  assert.ok(operators.doc.querySelector("select[name=operation]"), "operator page has no way to start");

  // Anyone can register. Nothing can be stored until the address is confirmed.
  const pat = new Browser();
  pat.address = "198.51.100.7";
  const before = log.length;
  const created = await pat.submit(await pat.get("/signup"), signupForm, {
    name: "Pat Public",
    email: "pat@public.example",
    password: "a public passphrase",
    confirm: "a public passphrase",
    accept: true,
  });
  assert.match(created.url, /\/app\?welcome=1$/);
  assert.match(text(created), /Confirm your email with the link we sent/);
  assert.ok(!created.doc.querySelector("input[name=ein]"), "organization form offered before the email was confirmed");
  await sleep(200);
  const link = log.slice(before).match(/Sign-in link for pat@public\.example: (\S+)/)?.[1];
  assert.ok(link, "verification link was not logged");
  await pat.submit(await pat.get(link), (f) => !!f.querySelector("input[name=token]"));
  let app = await pat.get("/app");
  assert.ok(app.doc.querySelector("input[name=ein]"), "organization form missing after confirmation");
  app = await pat.submit(app, (f) => !!f.querySelector("input[name=ein]"), { name: "Public Aviation LLC" });
  assert.match(text(app), /Public Aviation LLC/);
  // Tax and Books have no preparer: no start link, and the intake page explains instead of taking data.
  assert.match(text(app), /Form 990 preparation: opening soon|opening soon/);
  assert.ok(!app.doc.querySelectorAll("a").some((a) => /\/new\?product=/.test(a.getAttribute("href") ?? "")), "start link shown for a closed line");
  const desk = app.doc.querySelectorAll("a").find((a) => /^\/p120\//.test(a.getAttribute("href") ?? ""));
  assert.ok(desk, "open line (Part 120) not offered");
  const orgId = desk.getAttribute("href").split("/")[2];
  const closed = await pat.get(`/app/orgs/${orgId}/new?product=form-990`);
  assert.match(text(closed), /Opening soon/);
  assert.ok(!closed.doc.querySelector("input[name=period]"), "intake form shown for a closed line");
  assert.match(text(await pat.get(desk.getAttribute("href"))), /Start the program/);

  // A walk-in by emailed link is confirmed already but must accept the terms (signIn asserts the gate).
  const { landing } = await signIn("walkin@public.example");
  assert.match(landing.url, /\/app/);

  // The admin sees what still stands between this deployment and a clean launch.
  const { b: ada } = await signIn("ada@easier.company");
  const admin = await ada.get("/admin");
  assert.match(text(admin), /Launch readiness\s*Open to the public/);
  // With Easier Pay disconnected nothing can be ordered or reported paid; the orders already taken still show.
  assert.equal((await anon.get("/pay/part-135-review")).status, 404);
  assert.equal((await anon.request("/api/easier", { method: "POST", body: "{}" })).status, 404);
  assert.match(text(admin), /Online payments\s*Open item\s*EASIER_URL, EASIER_TOKEN and EASIER_WEBHOOK_SECRET are not all set/);
  assert.match(text(admin), /Online payments\s*Not connected.*Example Air LLC/);
  assert.match(text(admin), /Email delivery\s*Blocks launch\s*MAIL_TRANSPORT=log/);
  assert.match(text(admin), /Preparer of record \(Tax, Books\)\s*Open item/);
  assert.match(text(admin), /Legal text reviewed by counsel\s*Open item\s*Still marked draft: Terms of service, Privacy policy/);

  // Sign-up is limited per network address.
  const flood = new Browser();
  flood.address = "198.51.100.99";
  const page = await flood.get("/signup");
  let last;
  for (let i = 0; i < 11; i++) {
    const b = new Browser();
    b.address = flood.address;
    last = await b.submit(page, signupForm, { name: "F", email: `flood${i}@public.example`, password: "a flood passphrase", confirm: "a flood passphrase", accept: true });
    if (i < 10) assert.match(last.url, /\/app\?welcome=1$/, `sign-up ${i} was refused`);
  }
  assert.match(text(last), /Too many requests from this network/);
}

const stop = (code) => {
  try {
    process.kill(-server.pid, "SIGKILL");
  } catch {}
  payServer.close();
  rmSync(dbDir, { recursive: true, force: true });
  process.exit(code);
};

setTimeout(() => {
  console.error("E2E timed out\n--- server log ---\n" + log.slice(-4000));
  stop(1);
}, 240_000).unref();

main()
  .then(() => stop(0))
  .catch((err) => {
    console.error(err);
    console.error("--- server log ---\n" + log.slice(-4000));
    stop(1);
  });
