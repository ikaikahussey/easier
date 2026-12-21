"use client";

import { useEffect } from "react";

/**
 * Reports that a person opened this page, for the funnel at /admin. Sent from the browser so that
 * crawlers and link prefetches are not counted. It carries the step's name and nothing else.
 */
export function CountView({ line, step }: { line: string; step: "visit" | "save" }) {
  useEffect(() => {
    navigator.sendBeacon("/count", `${line} ${step}`);
  }, [line, step]);
  return null;
}
