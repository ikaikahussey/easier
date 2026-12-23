import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import { publicBaseUrl } from "@/core/launch";
import { activeTheme, themeStyle } from "@/ui/theme";

// The icons and the link-preview image are the icon.svg, apple-icon.png, favicon.ico and opengraph-image.png
// files in this folder; Next.js adds their tags to every page. Artwork sources are in /brand.
export const metadata: Metadata = {
  // Link previews need an absolute image address.
  metadataBase: new URL(publicBaseUrl() ?? "http://localhost:3000"),
  title: "easier.company — nonprofit returns and books at flat prices",
  description: "AI-prepared, professionally signed nonprofit tax and accounting services at published flat prices.",
  openGraph: { type: "website", siteName: "easier.company" },
  twitter: { card: "summary_large_image" },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" style={themeStyle(activeTheme())}>
      <body className="antialiased">{children}</body>
    </html>
  );
}
