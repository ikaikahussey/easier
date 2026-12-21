import "server-only";
import { isStaff } from "@/core/services/context";
import { countVisitor, type CountedStep } from "@/core/services/funnel";
import { currentActor } from "./session";
import { networkAddress } from "./throttle";

/**
 * Counts the current visitor at a step. Our own staff are not counted, nor are preview
 * deployments. Counting never gets in the visitor's way: a failure is logged and dropped.
 */
export async function countStep(line: string, step: CountedStep): Promise<void> {
  if (process.env.VERCEL_ENV === "preview") return;
  try {
    const actor = await currentActor();
    if (actor && isStaff(actor)) return;
    await countVisitor(line, step, await networkAddress());
  } catch (err) {
    console.error(err);
  }
}
