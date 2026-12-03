import { timingSafeEqual } from "node:crypto";
import { drain, expireStale } from "@/stack/comms";
import { retryNotifications } from "@/stack/pay";

/**
 * Daily upkeep, called by Vercel Cron with `Authorization: Bearer $CRON_SECRET`: drops approvals
 * nobody answered, sends anything still queued, and retries payment prompts an app missed.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET ?? "";
  const given = Buffer.from(req.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  if (secret.length < 16 || given.length !== expected.length || !timingSafeEqual(given, expected)) return new Response("Not found", { status: 404 });
  const stale = await expireStale();
  const sent = await drain();
  const prompts = await retryNotifications();
  return Response.json({ ...stale, ...sent, prompts });
}
