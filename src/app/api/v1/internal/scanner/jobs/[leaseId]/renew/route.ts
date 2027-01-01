import { z } from "zod";
import { scannerAuthorized, scannerJson, scannerConnection, scannerHeaders, scanError } from "@/server/files/scanner-gateway";
export const runtime = "nodejs";
export async function POST(request: Request, context: { params: Promise<{ leaseId: string }> }) {
  if (!scannerAuthorized(request)) return scanError("FORBIDDEN", 403);
  try {
    const id = z.uuid().parse((await context.params).leaseId), input = z.object({ leaseToken: z.uuid() }).strict().parse(await scannerJson(request));
    const leaseUntil = await scannerConnection("JOB_RUNTIME", async db => (await db.query("select ordyn_private.renew_scan($1,$2) as deadline", [id, input.leaseToken])).rows[0].deadline);
    return Response.json({ leaseUntil }, { headers: scannerHeaders });
  } catch { return scanError("LEASE_UNAVAILABLE", 409); }
}
