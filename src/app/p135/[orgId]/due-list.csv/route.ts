import { NotFoundError, ForbiddenError } from "@/core/services/context";
import { dueListCsv, part135Enabled } from "@/programs/part-135/service";
import { currentActor } from "@/ui/session";

/** Every item with a due date, earliest first, for a spreadsheet or scheduling system. Same access rules as the desk. */
export async function GET(_req: Request, { params }: { params: Promise<{ orgId: string }> }) {
  const actor = part135Enabled() ? await currentActor() : undefined;
  const { orgId } = await params;
  if (!actor || !/^[0-9a-f-]{36}$/i.test(orgId)) return new Response("Not found", { status: 404 });
  try {
    return new Response(await dueListCsv(actor, orgId), {
      headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="due-list.csv"', "Cache-Control": "private, no-store" },
    });
  } catch (e) {
    if (e instanceof NotFoundError || e instanceof ForbiddenError) return new Response("Not found", { status: 404 });
    throw e;
  }
}
