import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/core/db/client";
import { joinWaitlist, waitlistRequests } from "@/core/services/auth";
import { ForbiddenError } from "@/core/services/context";
import { countVisitor, funnelReport, isFunnelLine } from "@/core/services/funnel";
import { FUEL_TANKS, QUESTIONS, readAnswers, selfCheck, type Answers } from "@/programs/fuel-tanks/self-check";
import { freshDb, makeUser } from "./helpers/db";

const all = (a: "yes" | "no" | "unsure"): Answers => Object.fromEntries(QUESTIONS.map((q) => [q.id, a]));

describe("fuel tank self-check", () => {
  it("gives every question its own id and a citation to part 280", () => {
    expect(new Set(QUESTIONS.map((q) => q.id)).size).toBe(QUESTIONS.length);
    for (const q of QUESTIONS) expect(q.cite).toMatch(/^40 CFR 280\.\d+/);
  });

  it("sorts answers into gaps, things to find out, and in place", () => {
    const r = selfCheck({ ...all("yes"), overfill: "no", financial: "unsure", corrosion: "na" });
    expect(r.gaps.map((q) => q.id)).toEqual(["overfill"]);
    expect(r.unsure.map((q) => q.id)).toEqual(["financial"]);
    expect([r.inPlace, r.applies]).toEqual([7, 9]);
    expect(selfCheck(all("no"))).toMatchObject({ inPlace: 0, unsure: [], applies: QUESTIONS.length });
  });

  it("reads only offered answers", () => {
    const form: Record<string, unknown> = { ...all("yes"), monthly: "na", overfill: "toString", operators: undefined, corrosion: "na" };
    const { answers, missing } = readAnswers((n) => form[n]);
    expect(missing).toBe(3);
    expect(answers).not.toHaveProperty("monthly");
    expect(answers.corrosion).toBe("na");
  });
});

describe("fuel tank requests", () => {
  let db: Db;
  beforeEach(async () => void (db = await freshDb()));

  it("are listed for admins only, apart from other waitlist entries", async () => {
    const admin = await makeUser(db, "ada@tanks.example", "admin");
    const client = await makeUser(db, "client@tanks.example");
    await joinWaitlist("Owner@Station.example", "fuel_tanks");
    await joinWaitlist("pilot@air.example", "aviation");
    expect((await waitlistRequests(admin, "fuel_tanks")).map((r) => r.email)).toEqual(["owner@station.example"]);
    await expect(waitlistRequests(client, "fuel_tanks")).rejects.toThrow(ForbiddenError);
  });

  it("are counted from visit to request", async () => {
    const admin = await makeUser(db, "ada@tanks.example", "admin");
    for (const step of ["visit", "try", "ask"] as const) await countVisitor(FUEL_TANKS.slug, step, "203.0.113.5");
    await countVisitor(FUEL_TANKS.slug, "visit", "203.0.113.6");
    const line = (await funnelReport(admin, 7)).lines.find((l) => l.slug === FUEL_TANKS.slug)!;
    expect(line.steps.map((s) => s.count)).toEqual([2, 1, 1]);
    expect(isFunnelLine(FUEL_TANKS.slug)).toBe(true);
  });
});
