import type { Metadata } from "next";
import { readConfig } from "@/server/config";

export const publicPages: Record<string, string> = {
  "/": "Ordyn — Every commitment counts.",
  "/features": "Scope, approvals and revenue tracking",
  "/solutions": "Agency solutions",
  "/pricing": "Pricing and plan comparison",
  "/solutions/web": "Web development agencies",
  "/solutions/software": "Software development teams",
  "/solutions/marketing": "Digital marketing agencies",
  "/solutions/branding": "Creative and branding studios",
  "/solutions/consulting": "Consultancy firms",
  "/solutions/video": "Video production agencies",
};
export function pageMeta(path: string): Metadata {
  const title = Object.hasOwn(publicPages, path) ? publicPages[path] : null;
  if (!title)
    return {
      title:
        (
          {
            "/login": "Sign in",
            "/signup": "Create your account",
            "/agency/dashboard": "Agency dashboard",
            "/client/dashboard": "Client dashboard",
            "/account": "Account security",
            "/terms": "Terms",
            "/privacy": "Privacy",
          } as Record<string, string>
        )[path] ?? "Ordyn",
      robots: { index: false, follow: false },
    };
  const name = path === "/" ? title : title + " · Ordyn";
  const url = new URL(path, readConfig().APP_URL);
  const description =
    "Define project scope, secure client approvals and track revisions, change orders and payments in Ordyn.";
  const images = [
    {
      url: new URL("/ordyn-social.png", url),
      width: 1200,
      height: 630,
      alt: "Ordyn — Every commitment counts. A platinum ribbon surrounds an illustrative agency dashboard.",
    },
  ];
  return {
    title: name,
    description,
    alternates: { canonical: url },
    openGraph: {
      type: "website",
      siteName: "Ordyn",
      title: name,
      url,
      description,
      images,
    },
    twitter: { card: "summary_large_image", title: name, description, images },
    robots: { index: true, follow: true },
  };
}
