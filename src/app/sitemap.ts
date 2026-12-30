import type { MetadataRoute } from "next";
import { readConfig } from "@/server/config";
import { publicPages } from "./metadata";
export default function sitemap(): MetadataRoute.Sitemap {
  return Object.keys(publicPages).map((path) => ({
    url: new URL(path, readConfig().APP_URL).href,
  }));
}
