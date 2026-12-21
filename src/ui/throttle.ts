import "server-only";
import { headers } from "next/headers";
import { throttle, throttleKey } from "@/core/services/auth";

export const HOUR = 3600_000;

/** The visitor's network address, from the platform's forwarding header. Empty without one (local development). */
export async function networkAddress(): Promise<string> {
  const h = await headers();
  return (h.get("x-real-ip") || h.get("x-forwarded-for")?.split(",")[0] || "").trim();
}

/** Limits a public form per network address. Without an address there is nothing to key on and no limit applies. */
export async function limit(purpose: string, max: number, windowMs: number): Promise<void> {
  const address = await networkAddress();
  if (address) await throttle(throttleKey(purpose, address), max, windowMs);
}
