import "server-only";
import { cookies } from "next/headers";
import { DRAFT_TTL_MS, findStartDraft, type StartDraft } from "@/start";

/** Holds the token of the answers a visitor saved before creating an account. */
const COOKIE = "ec_start";

export const startToken = async () => (await cookies()).get(COOKIE)?.value;

export async function setStartToken(token: string) {
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: DRAFT_TTL_MS / 1000,
  });
}

export async function clearStartToken() {
  (await cookies()).delete(COOKIE);
}

/** The visitor's saved answers: from their cookie, or already attached to their account. */
export const pendingStart = async (userId?: string): Promise<StartDraft | undefined> =>
  findStartDraft({ token: await startToken(), userId });
