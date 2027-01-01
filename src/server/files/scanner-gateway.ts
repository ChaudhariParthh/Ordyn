import { timingSafeEqual } from "node:crypto";
import { Client } from "pg";
import { z } from "zod";
import { localConfig } from "../jobs/local-dispatch";
import { digestSchema, mimeType } from "../db/files";

export const scannerMetadata = z.object({ scannerVersion: z.string().min(1).max(120), definitionsAt: z.iso.datetime({ offset: true }) });
export const scanClaimSchema = scannerMetadata.extend({ maxFiles: z.literal(1) }).strict();
export const scanResultSchema = scannerMetadata.extend({ leaseToken: z.uuid(), attachmentId: z.uuid(), bytesVerified: z.string().regex(/^[1-9][0-9]{0,7}$/), digest: digestSchema, detectedMime: mimeType, result: z.enum(["clean", "infected", "error"]), reasonCode: z.string().regex(/^[A-Z0-9_]{1,64}$/).optional() }).strict();
export const scanBindingSchema = z.object({ attachmentId: z.uuid(), key: z.string(), finalKey: z.string(), digest: digestSchema, bytes: z.string(), mime: mimeType, leaseUntil: z.string() });
export function scannerAuthorized(request: Request) {
  const secret = process.env.ORDYN_SCANNER_SECRET;
  if (!secret || secret.length < 32) return false;
  const actual = Buffer.from(request.headers.get("authorization") ?? ""), expected = Buffer.from("Bearer " + secret);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
export function freshDefinitions(value: string) {
  const time = Date.parse(value), now = Date.now();
  return Number.isFinite(time) && time <= now + 300000 && time >= now - 48 * 3600000;
}
export async function scannerJson(request: Request) {
  if (!request.body) throw Error("INVALID_INPUT");
  const reader = request.body.getReader(); const chunks: Uint8Array[] = []; let size = 0;
  try {
    for (;;) { const item = await reader.read(); if (item.done) break; size += item.value.length; if (size > 4096) throw Error("INVALID_INPUT"); chunks.push(item.value); }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } finally { await reader.cancel().catch(() => undefined); }
}
export async function scannerConnection<T>(role: "JOB_CLAIM" | "JOB_RUNTIME", run: (db: Client) => Promise<T>) {
  const db = new Client({ connectionString: localConfig().role(role), connectionTimeoutMillis: 5000 });
  await db.connect(); try { return await run(db); } finally { await db.end(); }
}
export const scannerHeaders = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
export function scanError(code: string, status: number) { return Response.json({ error: { code } }, { status, headers: scannerHeaders }); }
