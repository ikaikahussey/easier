"use server";

import { redirect } from "next/navigation";
import { NotFoundError, ValidationError } from "@/core/services/context";
import { resumeOrder, startOrder } from "@/core/services/orders";
import { siteUrl } from "@/ui/site-url";
import { HOUR, limit } from "@/ui/throttle";

const str = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === "string" ? v : "";
};

function message(err: unknown): string {
  if (err instanceof ValidationError) return err.issues.join(" · ");
  if (err instanceof NotFoundError) return "Not found";
  console.error(err);
  return "Something went wrong. You have not been charged. Please try again.";
}

/** Starts an order from an offer's page and sends the buyer to the payment page. */
export async function startOrderAction(fd: FormData) {
  const offer = str(fd, "offer");
  const back = `/pay/${encodeURIComponent(offer)}`;
  let url: string;
  try {
    await limit("order", 10, HOUR);
    ({ url } = await startOrder(offer, { company: str(fd, "company"), name: str(fd, "name"), email: str(fd, "email"), headcount: str(fd, "headcount") }, siteUrl()));
  } catch (err) {
    redirect(`${back}?error=${encodeURIComponent(message(err))}#order`);
  }
  redirect(url);
}

/** Opens a new payment page for an order the buyer left unpaid. */
export async function resumeOrderAction(fd: FormData) {
  const page = `/pay/order/${encodeURIComponent(str(fd, "token"))}`;
  let next: { url: string } | undefined;
  try {
    await limit("order", 10, HOUR);
    next = await resumeOrder(str(fd, "token"), siteUrl());
  } catch (err) {
    redirect(`${page}?error=${encodeURIComponent(message(err))}`);
  }
  redirect(next?.url ?? page);
}
