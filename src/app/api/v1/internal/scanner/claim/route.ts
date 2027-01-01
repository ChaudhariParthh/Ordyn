import { limit } from "@/server/auth";
import { scannerAuthorized, scannerJson, scanClaimSchema, freshDefinitions, scannerConnection, scanBindingSchema, scannerHeaders, scanError } from "@/server/files/scanner-gateway";
export const runtime = "nodejs";
export async function POST(request: Request) {
  if (!scannerAuthorized(request)) return scanError("FORBIDDEN", 403);
  try {
    if (!(await limit("scanner-claim", 60, 30))) return scanError("RATE_LIMITED", 429);
    const input = scanClaimSchema.parse(await scannerJson(request));
    if (!freshDefinitions(input.definitionsAt)) return scanError("STALE_DEFINITIONS", 503);
    const job = await scannerConnection("JOB_CLAIM", async db => (await db.query("select * from ordyn_private.claim_jobs_filtered(1,'scan',null)")).rows[0]);
    if (!job) return new Response(null, { status: 204, headers: scannerHeaders });
    const binding = await scannerConnection("JOB_RUNTIME", async db => {
      const raw = (await db.query("select ordyn_private.scan_binding($1,$2) as result", [job.id, job.lease_token])).rows[0]?.result;
      if (!raw) { await db.query("select ordyn_private.finish_job($1,$2,'cancelled','TARGET_UNAVAILABLE',null,null)", [job.id, job.lease_token]); return null; }
      return scanBindingSchema.parse(raw);
    });
    if (!binding) return new Response(null, { status: 204, headers: scannerHeaders });
    return Response.json({ leaseId: job.id, leaseToken: job.lease_token, leaseUntil: binding.leaseUntil, attachmentId: binding.attachmentId, expectedDigest: binding.digest, expectedBytes: binding.bytes, quarantinePath: `/api/v1/internal/scanner/jobs/${job.id}/content`, claimedMime: binding.mime }, { headers: scannerHeaders });
  } catch { return scanError("SCANNER_UNAVAILABLE", 503); }
}
