import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { faaAirOperators, findOperator, parseAirOperators, sameCompany } from "@/core/connectors/air-operators";
import { configureServices, ForbiddenError, NotFoundError, ValidationError, type Actor } from "@/core/services/context";
import type { Db } from "@/core/db/client";
import { editCompany, pickCompany, refreshCompany, setTrialCompany } from "@/core/services/company";
import { createOrganization, getOrganization } from "@/core/services/organizations";
import * as p120 from "@/programs/part-120/service";
import * as p135 from "@/programs/part-135/service";
import { termsHash } from "@/programs/part-120/terms";
import { freshDb, makeUser } from "./helpers/db";

const workbook = readFileSync(new URL("./fixtures/part-135-operators.xlsx", import.meta.url));
const operators = parseAirOperators(workbook);
const ORG = "trial";
const ZONE = "Pacific/Honolulu";

describe("FAA operator list", () => {
  it("reads one entry per certificate with its aircraft", () => {
    expect(operators).toHaveLength(4);
    expect(operators[0]).toEqual({ name: "Trial Air, Inc.", certificate: "TRLA", parts: "121/135", office: "WP13", aircraft: "2 CE-208-B, 1 BHT-407-407" });
    expect(operators[1]!.name).toBe("Reef & Ridge Flyers LLC");
    expect(operators[3]!.aircraft).toBe("");
    expect(() => parseAirOperators(Buffer.from("<html>"))).toThrow();
  });

  it("matches only an unambiguous name, and otherwise offers close ones", () => {
    expect(findOperator(operators, "TRIAL AIR LLC").match?.certificate).toBe("TRLA");
    expect(findOperator(operators, "reef and ridge flyers, l.l.c.").match?.certificate).toBe("RRFA");
    const twin = findOperator(operators, "Twin Name Aviation");
    expect(twin.match).toBeUndefined();
    expect(twin.similar.map((o) => o.certificate)).toEqual(["TWNA", "TWNB"]);
    expect(findOperator(operators, "Reef Ridge Flyers")).toMatchObject({ similar: [{ certificate: "RRFA" }] });
    expect(findOperator(operators, "Unrelated Aviation")).toEqual({ similar: [] });
    expect(sameCompany("The Company Inc", "Company")).toBe(false); // a name made only of suffix words is compared whole
  });

  it("is fetched once a day, keeps the last copy when a refresh fails, and never throws", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    let now = 0;
    let up = false;
    const fetched = vi.fn(async () => (up ? new Response(new Uint8Array(workbook), { headers: { "last-modified": "Mon, 21 Dec 2026 18:24:44 GMT" } }) : new Response("no", { status: 503 })));
    const source = faaAirOperators(fetched as unknown as typeof fetch, () => now);
    expect(await source.list()).toBeUndefined();
    await source.list();
    expect(fetched).toHaveBeenCalledTimes(1); // it waits before trying again
    up = true;
    now += 6 * 60_000;
    const [a] = await Promise.all([source.list(), source.list()]);
    expect(a).toMatchObject({ asOf: "2026-12-21", operators: { length: 4 } });
    expect(fetched).toHaveBeenCalledTimes(2);
    up = false;
    now += 25 * 3600_000;
    expect((await source.list())?.operators).toHaveLength(4);
    quiet.mockRestore();
  });
});

describe("company details", () => {
  let db: Db;
  let owner: Actor;
  beforeEach(async () => {
    db = await freshDb();
    owner = await makeUser(db, "owner@company.example");
    configureServices({ airOperators: { list: async () => ({ asOf: "2026-12-21", operators }) } });
  });
  const open = (company: string) => p135.openTrial({ company, timeZone: ZONE });
  const details = async (v: Awaited<ReturnType<typeof open>>) => (await p135.getDesk(v, ORG)).companyDetails!;

  it("fills in from the list, follows a new name, and stops once edited", async () => {
    const v = await open("trial air");
    expect(await details(v)).toMatchObject({ certificate: "TRLA", office: "WP13", source: "faa", asOf: "2026-12-21", listedName: "Trial Air, Inc." });
    await setTrialCompany(v, "part-135", "Somebody Else");
    expect(await details(v)).toEqual({ lookup: "none" });
    await setTrialCompany(v, "part-135", "Trial Air");
    await editCompany(v, ORG, "part-135", { certificate: " TRLZ ", aircraft: "1 CE-208-B" });
    await setTrialCompany(v, "part-135", "Reef & Ridge Flyers");
    expect(await details(v)).toEqual({ certificate: "TRLZ", aircraft: "1 CE-208-B", source: "user" });
    await refreshCompany(v, ORG, "part-135", "Nobody Air");
    expect(await details(v)).toMatchObject({ certificate: "TRLZ", source: "user", lookup: "none" });
    await refreshCompany(v, ORG, "part-135", "Reef & Ridge Flyers"); // asked for, so it replaces
    expect(await details(v)).toMatchObject({ certificate: "RRFA", source: "faa" });
    await expect(editCompany(v, ORG, "part-135", { certificate: "x".repeat(21) })).rejects.toThrow(ValidationError);
  });

  it("lets the user pick from close names", async () => {
    const v = await open("Twin Name Aviation");
    expect((await details(v)).similar).toHaveLength(2);
    await expect(pickCompany(v, ORG, "part-135", "NOPE")).rejects.toThrow(/not on the FAA list/);
    await pickCompany(v, ORG, "part-135", "TWNB");
    expect(await details(v)).toMatchObject({ certificate: "TWNB", office: "GL07" });
    expect((await details(v)).similar).toBeUndefined();
  });

  it("opens the desk when the list cannot be read", async () => {
    configureServices({ airOperators: { list: async () => undefined } });
    expect(await details(await open("Trial Air"))).toEqual({ lookup: "unavailable" });
  });

  it("goes with a saved desk to the same company only, and members alone can change it", async () => {
    const v = await p120.openTrial({ company: "Trial Air", operation: "part135", timeZone: ZONE });
    const org = await createOrganization(owner, { name: "Trial Air LLC", website: "https://trial.example" });
    await p120.saveTrial(owner, org.id, v, { registrationKind: "a449", registrationRef: "A449", termsHash: termsHash(), signerName: "Kai", signerTitle: "DO" });
    expect((await p120.getDesk(owner, org.id)).companyDetails).toMatchObject({ certificate: "TRLA" });
    await editCompany(owner, org.id, "part-120", { certificate: "TRLB" });
    expect((await getOrganization(owner, org.id)).profile).toMatchObject({ website: "https://trial.example", aviation: { certificate: "TRLB", source: "user" } });

    const other = await makeUser(db, "other@company.example");
    const staff = await makeUser(db, "staff@company.example", "admin");
    await expect(editCompany(other, org.id, "part-120", { certificate: "X" })).rejects.toThrow(NotFoundError);
    await expect(editCompany(staff, org.id, "part-120", { certificate: "X" })).rejects.toThrow(ForbiddenError);

    const different = await createOrganization(owner, { name: "Different Air" });
    await p135.saveTrial(owner, different.id, await open("Trial Air"));
    expect((await p135.getDesk(owner, different.id)).companyDetails?.certificate).toBeUndefined();
  });
});
