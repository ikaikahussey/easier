import { notFound, redirect } from "next/navigation";
import { part120Enabled } from "@/programs/part-120/service";
import { Part120Desk } from "@/ui/part120-desk";
import { requireActor } from "@/ui/session";

type Query = { view?: string; error?: string; open?: string };

/** An organization's own desk. The public page and the trial desk are under /part-120. */
export default async function OrganizationDesk({ params, searchParams }: { params: Promise<{ orgId: string }>; searchParams: Promise<Query> }) {
  if (!part120Enabled()) notFound();
  const actor = await requireActor();
  if (actor.role !== "client") redirect("/review");
  const { orgId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(orgId)) notFound();
  return <Part120Desk user={actor} actor={actor} orgId={orgId} base={`/p120/${orgId}`} query={await searchParams} />;
}
