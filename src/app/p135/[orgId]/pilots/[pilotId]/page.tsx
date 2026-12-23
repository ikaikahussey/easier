import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { part135Enabled } from "@/programs/part-135/service";
import { OperatorPilotPage } from "@/ui/part135-operator-pilot";
import type { PilotQuery } from "@/ui/part135-pilot";
import { requireActor } from "@/ui/session";

export const metadata: Metadata = { title: "Pilot — easier.company", robots: { index: false } };

/** One pilot of an organization's desk. */
export default async function OrganizationPilot({ params, searchParams }: { params: Promise<{ orgId: string; pilotId: string }>; searchParams: Promise<PilotQuery> }) {
  if (!part135Enabled()) notFound();
  const actor = await requireActor();
  const { orgId, pilotId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(orgId)) notFound();
  return <OperatorPilotPage user={actor} actor={actor} orgId={orgId} base={`/p135/${orgId}`} pilotId={pilotId} query={await searchParams} />;
}
