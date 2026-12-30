import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { takerLinkAction } from "@/app/desks/actions";
import { CryptoError } from "@/core/crypto";
import { NotFoundError } from "@/core/services/context";
import { liveDesk } from "@/programs/desks";
import { linkDesk, openLink } from "@/programs/desks/service";
import { Shell } from "@/ui/components";
import { TakerPage, type TakerQuery } from "@/ui/desk-taker";
import { HOUR, limit } from "@/ui/throttle";

export const dynamic = "force-dynamic";

// Kept out of search engines. The site's Referrer-Policy is same-origin, so this address is never sent to
// another site. It is not tightened to no-referrer here: browsers then post forms with "Origin: null" and
// the test could not be submitted (see next.config.ts).
export const metadata: Metadata = { title: "Your tests — easier.company", robots: { index: false, follow: false } };

/**
 * A test-taker's own page, opened from their private link with no account. The link is the only
 * credential, so a wrong, replaced, expired or turned-off one is simply not found, and opens are
 * limited per network address.
 */
export default async function TakerLinkPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<TakerQuery> }) {
  const { token } = await params;
  const view = await (async () => {
    if (!liveDesk(linkDesk(token))) throw new NotFoundError();
    await limit("taker", 120, HOUR);
    return openLink(token);
  })().catch((e) => {
    if (e instanceof NotFoundError || e instanceof CryptoError) notFound();
    throw e;
  });
  return (
    <Shell>
      <TakerPage view={view} here={`/t/${token}`} action={takerLinkAction} hidden={{ token }} query={await searchParams} />
    </Shell>
  );
}
