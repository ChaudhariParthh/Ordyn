import type { MetadataRoute } from "next";
import { publicOrigin, publicPages } from "./metadata";
export default function sitemap(): MetadataRoute.Sitemap {
  const origin = publicOrigin();
  if (!origin) return [];
  return Object.keys(publicPages).map((path) => ({
    url: new URL(path, origin).href,
  }));
}
