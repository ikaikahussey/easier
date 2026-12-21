import { describe, expect, it } from "vitest";
import { getProgram, PROGRAMS } from "@/programs";
import { priceRows, priceSummary, yearlyCents } from "@/programs/pricing";

describe("program pricing", () => {
  it("publishes the Part 120 prices", () => {
    const { pricing } = getProgram("part-120");
    expect(priceSummary(pricing)).toBe("From $99 a month for up to 10 covered employees.");
    expect(priceRows(pricing)).toEqual([
      { size: "Up to 10 covered employees", price: "$99 a month", yearly: "$1,188" },
      { size: "11 to 50 covered employees", price: "$249 a month", yearly: "$2,988" },
      { size: "More than 50 covered employees", price: "Ask us for a quote" },
    ]);
  });

  it("publishes the Part 135 prices", () => {
    expect(priceRows(getProgram("part-135").pricing)).toEqual([
      { size: "Up to 10 pilots", price: "$49 a month", yearly: "$588" },
      { size: "11 to 25 pilots", price: "$99 a month", yearly: "$1,188" },
      { size: "More than 25 pilots", price: "Ask us for a quote" },
    ]);
  });

  it("keeps every program's tiers ascending in size and price", () => {
    for (const { pricing } of PROGRAMS) {
      pricing.tiers.slice(1).forEach((t, i) => {
        expect(t.upTo).toBeGreaterThan(pricing.tiers[i]!.upTo);
        expect(yearlyCents(t)).toBeGreaterThan(yearlyCents(pricing.tiers[i]!));
      });
    }
  });
});
