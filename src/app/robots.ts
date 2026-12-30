import type { MetadataRoute } from "next";

/** Public pages may be indexed; everything behind sign-in may not. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/app", "/engagements", "/review", "/admin", "/p120", "/p135", "/pilot/", "/part-120/desk", "/part-120/save", "/part-135/desk", "/part-135/save", "/account", "/auth", "/d/", "/t/", "/*/desk", "/*/save"] },
  };
}
