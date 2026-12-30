import type { MetadataRoute } from "next";
import { readConfig } from "@/server/config";
export default function robots(): MetadataRoute.Robots {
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
    sitemap: new URL("/sitemap.xml", readConfig().APP_URL).href,
  };
}
