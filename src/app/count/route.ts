import { isFunnelLine } from "@/core/services/funnel";
import { countStep } from "@/ui/funnel";

/** Page views reported by CountView. Other steps are counted where they happen, on the server. */
export async function POST(req: Request) {
  const site = req.headers.get("sec-fetch-site");
  const [line = "", step, extra] = (await req.text()).slice(0, 100).split(" ");
  if ((site && site !== "same-origin") || !isFunnelLine(line) || (step !== "visit" && step !== "save") || extra !== undefined) return new Response(null, { status: 400 });
  await countStep(line, step);
  return new Response(null, { status: 204 });
}
