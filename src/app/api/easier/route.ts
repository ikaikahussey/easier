import { PayError } from "@/core/pay";
import { NotFoundError } from "@/core/services/context";
import { recordPayEvent } from "@/core/services/orders";

export const dynamic = "force-dynamic";

/**
 * Where Easier Pay forwards payment events, signed with EASIER_WEBHOOK_SECRET. This address is
 * the project's webhook URL in Easier Pay. A 2xx tells it the event was received; an event that
 * is not a payment of a known order is received and ignored, so it is not sent again.
 */
export async function POST(req: Request) {
  const raw = await req.text();
  try {
    return Response.json(await recordPayEvent(raw, req.headers.get("x-easier-signature")));
  } catch (err) {
    if (err instanceof PayError) return Response.json({ error: err.code }, { status: err.status });
    if (err instanceof NotFoundError) return Response.json({ error: "not_found" }, { status: 404 });
    console.error(err);
    return Response.json({ error: "internal" }, { status: 500 });
  }
}
