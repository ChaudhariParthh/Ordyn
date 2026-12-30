import type { Metadata } from "next";
import type { ReactNode } from "react";
import { readConfig } from "@/server/config";
import { ThemeProvider } from "@/components/theme-provider";
import "@fontsource-variable/geist";
import "@fontsource-variable/source-serif-4";
import "@fontsource-variable/source-serif-4/wght-italic.css";
import "@/styles/globals.css";
import "@/styles/ordyn.css";

export const metadata: Metadata = {
  title: "Ordyn",
  robots: { index: false, follow: false },
  description: "Every commitment counts.",
  manifest: "/site.webmanifest",
  icons: {
    icon: [
      "/favicon.ico",
      ...["light", "dark"].map((mode) => ({
        url: "/brand/favicon-" + mode + ".svg",
        type: "image/svg+xml",
        media: "(prefers-color-scheme: " + mode + ")",
      })),
    ],
    apple: "/brand/180.png",
  },
  metadataBase: new URL(readConfig().APP_URL),
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
