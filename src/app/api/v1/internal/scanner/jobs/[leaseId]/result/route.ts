import { z } from "zod";
import { scannerAuthorized, scannerJson, scannerConnection, scanResultSchema, scanBindingSchema, freshDefinitions, scannerHeaders, scanError } from "@/server/files/scanner-gateway";
import { promoteClean } from "@/server/files/private-storage";
export const runtime = "nodejs";
export async function POST(request: Request, context: { params: Promise<{ leaseId: string }> }) {
  if (!scannerAuthorized(request)) return scanError("FORBIDDEN", 403);
  try {
    const id = z.uuid().parse((await context.params).leaseId), input = scanResultSchema.parse(await scannerJson(request));
    if (!freshDefinitions(input.definitionsAt)) return scanError("STALE_DEFINITIONS", 503);
    const result = await scannerConnection("JOB_RUNTIME", async db => {
      const args = [id, input.leaseToken, input.attachmentId, input.bytesVerified, Buffer.from(input.digest, "hex"), input.detectedMime, input.scannerVersion, input.definitionsAt, input.result, input.reasonCode ?? null];
      if (input.result !== "clean") return (await db.query("select ordyn_private.complete_scan($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as result", args)).rows[0].result;
      // Local promotion is a same-volume operation. The lease and organization
      // lock prevent cancellation from racing that operation; no network I/O is held here.
      await db.query("begin");
      try {
        const raw = await db.query("select ordyn_private.scan_binding($1,$2) as result", [id, input.leaseToken]);
        const binding = scanBindingSchema.parse(raw.rows[0]?.result);
        if (binding.attachmentId !== input.attachmentId || binding.digest !== input.digest || binding.bytes !== input.bytesVerified || binding.mime !== input.detectedMime) throw Error("STALE_STATE");
        await promoteClean(binding.key, binding.finalKey, Number(binding.bytes), binding.mime, binding.digest);
        const result = (await db.query("select ordyn_private.complete_scan($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as result", args)).rows[0].result;
        await db.query("commit"); return result;
      } catch (error) {
        await db.query("rollback");
        // An already completed identical result has a durable receipt.
        if ((error as { code?: string }).code === "42501") return (await db.query("select ordyn_private.complete_scan($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as result", args)).rows[0].result;
        throw error;
      }
    });
    return Response.json(result, { status: 202, headers: scannerHeaders });
  } catch { return scanError("STALE_STATE", 409); }
}
