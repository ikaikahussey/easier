import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { pilotLinkAction } from "@/app/p135/actions";
import { NotFoundError } from "@/core/services/context";
import { openLink, part135Enabled } from "@/programs/part-135/service";
import { Shell } from "@/ui/components";
import { PilotPage, type PilotQuery } from "@/ui/part135-pilot";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Your Part 135 page — easier.company", robots: { index: false } };

/** A pilot's own page, opened from their private link with no account. */
export default async function LinkedPilot({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<PilotQuery> }) {
  if (!part135Enabled()) notFound();
  const { token } = await params;
  const { orgName, pilot, state, today } = await openLink(token).catch((e) => {
    if (e instanceof NotFoundError) notFound();
    throw e;
  });
  return (
    <Shell>
      <PilotPage viewer="pilot" state={state} pilot={pilot} today={today} orgName={orgName} here={`/pilot/${token}`} action={pilotLinkAction} hidden={{ token }} query={await searchParams} />
    </Shell>
  );
}
