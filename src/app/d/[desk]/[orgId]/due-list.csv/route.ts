import { ForbiddenError, NotFoundError } from "@/core/services/context";
import { liveDesk } from "@/programs/desks";
import { dueListCsv } from "@/programs/desks/service";
import { currentActor } from "@/ui/session";

/** Every item with a due date, earliest first, for a spreadsheet. Same access rules as the desk. */
export async function GET(_req: Request, { params }: { params: Promise<{ desk: string; orgId: string }> }) {
  const { desk, orgId } = await params;
  const def = liveDesk(desk);
  const actor = def ? await currentActor() : undefined;
  if (!def || !actor || !/^[0-9a-f-]{36}$/i.test(orgId)) return new Response("Not found", { status: 404 });
  try {
    return new Response(await dueListCsv(actor, def.slug, orgId), {
      headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="due-list.csv"', "Cache-Control": "private, no-store" },
    });
  } catch (e) {
    if (e instanceof NotFoundError || e instanceof ForbiddenError) return new Response("Not found", { status: 404 });
    throw e;
  }
}
