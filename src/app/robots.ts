import type { MetadataRoute } from "next";
import { publicOrigin } from "./metadata";
export default function robots(): MetadataRoute.Robots {
  const origin = publicOrigin();
  if (!origin) return { rules: { userAgent: "*", disallow: "/" } };
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: [
        "/api/",
        "/invite/",
        "/agency/",
        "/client/",
        "/account",
        "/preview/",
        "/select-workspace",
      ],
    },
    sitemap: new URL("/sitemap.xml", origin).href,
  };
}
