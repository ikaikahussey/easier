import { notFound } from "next/navigation";
import { part135Enabled } from "@/programs/part-135/service";
import { Part135Desk } from "@/ui/part135-desk";
import { requireActor } from "@/ui/session";

type Query = { view?: string; error?: string; open?: string };

/** An organization's own desk. The public page and the trial desk are under /part-135. */
export default async function OrganizationDesk({ params, searchParams }: { params: Promise<{ orgId: string }>; searchParams: Promise<Query> }) {
  if (!part135Enabled()) notFound();
  const actor = await requireActor();
  const { orgId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(orgId)) notFound();
  return <Part135Desk user={actor} actor={actor} orgId={orgId} base={`/p135/${orgId}`} query={await searchParams} />;
}
