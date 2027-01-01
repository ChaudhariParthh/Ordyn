import "server-only";
import { connection } from "next/server";
import { drizzle } from "drizzle-orm/node-postgres";
import { db } from "./auth";
import { readPublishedCatalog } from "./db/entitlements";

export async function publicCatalog() {
  await connection();
  try {
    const executor = drizzle(db());
    const [international, india] = await Promise.all([
      readPublishedCatalog(executor, "international"),
      readPublishedCatalog(executor, "india"),
    ]);
    return { international, india };
  } catch {
    return null;
  }
}
