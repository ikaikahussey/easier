import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  // Not "no-referrer": browsers then send "Origin: null" with a plain form post, and Next.js refuses the
  // server action. That broke every form used without JavaScript or before it had loaded.
  { key: "Referrer-Policy", value: "same-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  {
    key: "Content-Security-Policy",
    value: [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data:",
      "connect-src 'self'",
      // Order forms answer with a redirect to the payment page, and browsers apply form-action to that redirect.
      "form-action 'self' https://checkout.stripe.com",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "object-src 'none'",
    ].join("; "),
  },
];

const config: NextConfig = {
  serverExternalPackages: ["@electric-sql/pglite"],
  poweredByHeader: false,
  experimental: { serverActions: { bodySizeLimit: "6mb" } },
  async headers() {
    // Client data pages must not be cached by browsers or intermediaries.
    return [
      { source: "/:path*", headers: securityHeaders },
      { source: "/(app|engagements|review|p120|p135)/:path*", headers: [{ key: "Cache-Control", value: "private, no-store" }] },
      { source: "/(part-120|part-135)/:page(desk|save)", headers: [{ key: "Cache-Control", value: "private, no-store" }] },
      { source: "/(part-135/desk/pilots|pilot)/:path*", headers: [{ key: "Cache-Control", value: "private, no-store" }] },
      { source: "/pay/order/:path*", headers: [{ key: "Cache-Control", value: "private, no-store" }] },
      // Desks built from a definition: an organization's desk, a trial desk, and a test-taker's page.
      { source: "/(d|t)/:path*", headers: [{ key: "Cache-Control", value: "private, no-store" }] },
      { source: "/:desk/:page(desk|save)", headers: [{ key: "Cache-Control", value: "private, no-store" }] },
    ];
  },
};

export default config;
