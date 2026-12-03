/** What Easier Stack reaches outside the process for. Tests replace all three. */
export interface StackDeps {
  fetch: typeof fetch;
  now: () => Date;
  env: Record<string, string | undefined>;
}

let deps: StackDeps | undefined;

export function configureStack(d: Partial<StackDeps> | undefined) {
  deps = d ? { fetch: d.fetch ?? fetch, now: d.now ?? (() => new Date()), env: d.env ?? process.env } : undefined;
}

export const stackDeps = (): StackDeps => (deps ??= { fetch: (...a) => fetch(...a), now: () => new Date(), env: process.env });

/** A vendor refused or could not be reached. The message is safe to show the project's owner. */
export class ProviderError extends Error {}
/** The deployment is missing a key this product needs. */
export class NotConfiguredError extends Error {}
