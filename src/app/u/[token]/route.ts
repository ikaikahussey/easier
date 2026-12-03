import { readUnsubscribeToken, unsubscribeByToken } from "@/stack/comms";

/**
 * The unsubscribe link in an Easier Comms email. Opening it shows a button (mail scanners open
 * links, so a visit alone changes nothing); the button, or a mail app's one-click POST, opts out.
 */
export const dynamic = "force-dynamic";

const page = (title: string, body: string, status = 200) =>
  new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title></head>` +
      `<body style="font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem;line-height:1.5"><h1 style="font-size:1.5rem">${title}</h1>${body}</body></html>`,
    { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } },
  );

export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!readUnsubscribeToken(token)) return page("This link is not valid", "<p>Use the unsubscribe link from a recent email.</p>", 404);
  return page("Unsubscribe", `<p>Stop email from this sender to your address.</p><form method="post"><button style="font:inherit;padding:.6rem 1rem;cursor:pointer">Unsubscribe</button></form>`);
}

export async function POST(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const done = await unsubscribeByToken(token);
  if (!done) return page("This link is not valid", "<p>Use the unsubscribe link from a recent email.</p>", 404);
  return page("You are unsubscribed", "<p>This sender will not email this address again.</p>");
}
