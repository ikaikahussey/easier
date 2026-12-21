import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { withSystem, type Db } from "@/core/db/client";
import * as schema from "@/core/db/schema";
import { createOrganization, listOrganizations } from "@/core/services/organizations";
import { consumeLogin, hasPassword, loginWithPassword, requestLogin, signUp } from "@/core/services/auth";
import { siteTerms } from "@/core/site-terms";
import { freshDb } from "./helpers/db";

let db: Db;
beforeAll(async () => {
  db = await freshDb();
});

describe("account registration cannot be used to take an identity", () => {
  it("does not let anyone register a staff email; staff start from an emailed link", async () => {
    delete process.env.SITE_ACCESS;
    process.env.ADMIN_EMAILS = "boss@easier.company";
    process.env.REVIEWER_EMAILS = "rev@easier.company";
    for (const email of ["boss@easier.company", "rev@easier.company"]) {
      expect(await signUp(email, "attacker chosen password", undefined, siteTerms().hash)).toBeUndefined();
      expect(await loginWithPassword(email, "attacker chosen password")).toBeUndefined();
      const rows = await withSystem((tx) => tx.select().from(schema.users).where(eq(schema.users.email, email)));
      expect(rows).toHaveLength(0);
    }
    // The real owner still gets the staff role through the link.
    expect(await consumeLogin((await requestLogin("boss@easier.company"))!)).toMatchObject({ role: "admin", emailVerified: true });
  });

  it("drops a password set before the address was proved when the link opens in another browser", async () => {
    process.env.ACCESS_EMAILS = "tester@b.org";
    const att = (await signUp("tester@b.org", "attacker chosen password", undefined, siteTerms().hash))!;
    expect(att.actor).toMatchObject({ role: "client", emailVerified: false });
    const owner = (await consumeLogin((await requestLogin("tester@b.org"))!))!;
    expect(owner).toMatchObject({ id: att.actor.id, emailVerified: true });
    expect(await hasPassword(owner.id)).toBe(false);
    await createOrganization({ ...owner, termsAccepted: true }, { name: "Owner Org" });
    expect(await loginWithPassword("tester@b.org", "attacker chosen password")).toBeUndefined();
    expect((await listOrganizations(owner)).map((o) => o.name)).toContain("Owner Org");
  });

  it("keeps the password when the registering browser opens the link, and after verification", async () => {
    process.env.ACCESS_EMAILS = "keeper@c.org";
    const reg = (await signUp("keeper@c.org", "my own long password", undefined, siteTerms().hash))!;
    await consumeLogin(reg.token, { signedInAs: reg.actor.id }); // same browser that registered
    await consumeLogin((await requestLogin("keeper@c.org"))!); // a later link from anywhere must not clear it
    expect(await loginWithPassword("keeper@c.org", "my own long password")).toMatchObject({ id: reg.actor.id });
  });
});
