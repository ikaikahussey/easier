import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { liveDesk } from "@/programs/desks";
import { DeskPage, type DeskQuery } from "@/ui/desk";
import { requireActor } from "@/ui/session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Compliance desk — easier.company", robots: { index: false } };

/** An organization's own desk. The public page and the trial desk are under the desk's own address. */
export default async function OrganizationDesk({ params, searchParams }: { params: Promise<{ desk: string; orgId: string }>; searchParams: Promise<DeskQuery> }) {
  const { desk, orgId } = await params;
  const def = liveDesk(desk);
  if (!def) notFound();
  const actor = await requireActor();
  if (!/^[0-9a-f-]{36}$/i.test(orgId)) notFound();
  return <DeskPage def={def} user={actor} actor={actor} orgId={orgId} base={`/d/${def.slug}/${orgId}`} query={await searchParams} />;
}
