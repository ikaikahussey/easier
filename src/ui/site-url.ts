/** The address of this deployment, for links people open from outside the site. */
export function siteUrl(): string {
  const host =
    process.env.VERCEL_ENV === "production"
      ? process.env.VERCEL_PROJECT_PRODUCTION_URL
      : process.env.VERCEL_BRANCH_URL || process.env.VERCEL_URL;
  return process.env.APP_URL || (host ? `https://${host}` : "http://localhost:3000");
}
