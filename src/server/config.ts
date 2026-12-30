import "server-only";
import { z } from "zod";

const schema = z.object({
  APP_URL: z.url().default("http://localhost:3000"),
  AI_ENABLED: z.literal("false").default("false"),
});

export function readConfig() {
  return schema.parse({
    APP_URL: process.env.APP_URL,
    AI_ENABLED: process.env.AI_ENABLED,
  });
}
