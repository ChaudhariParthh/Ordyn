import { Readable } from "node:stream";
import { z } from "zod";
import { scannerAuthorized, scannerConnection, scanBindingSchema, scannerHeaders, scanError } from "@/server/files/scanner-gateway";
import { fileStream } from "@/server/files/private-storage";
export const runtime = "nodejs";
export async function GET(request: Request, context: { params: Promise<{ leaseId: string }> }) {
  if (!scannerAuthorized(request)) return scanError("FORBIDDEN", 403);
  try {
    const id = z.uuid().parse((await context.params).leaseId), token = z.uuid().parse(request.headers.get("x-scan-lease"));
    const binding = await scannerConnection("JOB_RUNTIME", async db => scanBindingSchema.parse((await db.query("select ordyn_private.scan_binding($1,$2) as result", [id, token])).rows[0]?.result));
    const body = await fileStream(binding.key).catch(() => fileStream(binding.finalKey));
    if (body.bytes !== Number(binding.bytes)) { body.stream.destroy(); return scanError("STALE_STATE", 409); }
    return new Response(Readable.toWeb(body.stream) as ReadableStream, { headers: { ...scannerHeaders, "Content-Type": "application/octet-stream", "Content-Length": binding.bytes } });
  } catch { return scanError("LEASE_UNAVAILABLE", 409); }
}
