import { randomUUID, createHash } from "node:crypto";
import { Readable } from "node:stream";
import { z } from "zod";
import { identity, limit, origin, roleUrl } from "@/server/auth";
import { withLocalTransaction } from "@/server/db/local";
import { fileScopeSchema, uploadBinding, finishUpload, readPrivateFile } from "@/server/db/files";
import { fileLimit, fileStream, writeQuarantine, withObjectLock } from "@/server/files/private-storage";
import { verifyDownloadTicket } from "@/server/files/tickets";

export const runtime = "nodejs";
const privateHeaders = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
function failed(code: string, status: number) { return Response.json({ error: { code } }, { status, headers: privateHeaders }); }
export async function PUT(request: Request, context: { params: Promise<{ attachmentId: string }> }) {
  try {
    if (request.headers.get("origin") !== origin) return failed("FORBIDDEN", 403);
    const user = await identity(request.headers);
    if (!user?.consent || (user.enrolled && !user.challenged)) return failed("UNAUTHENTICATED", 401);
    if (!(await limit("file-upload:" + user.actorId, 60, 10))) return failed("RATE_LIMITED", 429);
    const url = new URL(request.url), params = await context.params;
    const scope = fileScopeSchema.parse({ orgId: url.searchParams.get("orgId"), projectId: url.searchParams.get("projectId") ?? undefined, attachmentId: params.attachmentId, portal: "agency" });
    const reservation = z.uuid().parse(url.searchParams.get("reservationId")), intent = z.uuid().parse(request.headers.get("Idempotency-Key"));
    const scoped = { orgId: scope.orgId, projectId: scope.projectId, actorId: user.actorId, sessionId: user.sessionId, portal: "agency" as const };
    const binding = await withLocalTransaction(roleUrl("business"), scoped, tx => uploadBinding(tx, scope, reservation));
    const length = Number(binding.declaredBytes), contentLength = request.headers.get("content-length");
    if (length > fileLimit() || (contentLength && Number(contentLength) !== length)) return failed("CONTENT_TOO_LARGE", 413);
    if (!request.body || request.headers.get("content-type")?.split(";")[0] !== binding.mime) return failed("UNSUPPORTED_MEDIA", 415);
    const result = await withObjectLock(binding.key, async () => {
    const current = await withLocalTransaction(roleUrl("business"), scoped, tx => uploadBinding(tx, scope, reservation));
    let verified;
    if (current.state === "reserved") verified = await writeQuarantine(current.key, request.body!, length, current.mime, current.digest, Date.parse(current.expiresAt));
    else {
      const reader = request.body!.getReader(), hash = createHash("sha256"); let bytes = 0;
      try { for (;;) { const item = await reader.read(); if (item.done) break; bytes += item.value.length; if (bytes > length) throw Error("CONTENT_TOO_LARGE"); hash.update(item.value); } }
      finally { await reader.cancel().catch(() => undefined); }
      verified = { bytes, mime: binding.mime, digest: hash.digest("hex") };
    }
    return withLocalTransaction(roleUrl("business"), scoped, tx => finishUpload(tx, scope, reservation, intent, verified));
    });
    return Response.json({ attachment: { id: result.id, state: result.state }, job: { id: result.jobId } }, { status: 202, headers: privateHeaders });
  } catch (error) {
    const cause = error instanceof Error ? error.cause ?? error : error, message = cause instanceof Error ? cause.message : "";
    return failed(message === "CONTENT_TOO_LARGE" ? "CONTENT_TOO_LARGE" : message === "FORBIDDEN" ? "FORBIDDEN" : "UPLOAD_UNAVAILABLE", message === "CONTENT_TOO_LARGE" ? 413 : message === "FORBIDDEN" ? 403 : 409);
  }
}
export async function GET(request: Request, context: { params: Promise<{ attachmentId: string }> }) {
  try {
    const user = await identity(request.headers);
    if (!user?.consent || (user.enrolled && !user.challenged)) return failed("UNAUTHENTICATED", 401);
    if (!(await limit("file-download:" + user.actorId, 60, 60))) return failed("RATE_LIMITED", 429);
    const ticket = verifyDownloadTicket(new URL(request.url).searchParams.get("ticket") ?? "", user.actorId, user.sessionId);
    if (ticket.attachmentId !== (await context.params).attachmentId) return failed("NOT_FOUND", 404);
    const file = await withLocalTransaction(roleUrl(ticket.portal === "client" ? "client" : "business"), { orgId: ticket.orgId, projectId: ticket.projectId, actorId: user.actorId, sessionId: user.sessionId, portal: ticket.portal }, tx => readPrivateFile(tx, ticket,true));
    if (file.digest !== ticket.digest) return failed("NOT_FOUND", 404);
    const body = await fileStream(file.key);
    if (body.bytes !== Number(file.bytes)) { body.stream.destroy(); return failed("FILE_UNAVAILABLE", 503); }
    const safe = file.filename.replace(/[^a-zA-Z0-9._-]/g, "_") || randomUUID();
    return new Response(Readable.toWeb(body.stream) as ReadableStream, { headers: { ...privateHeaders, "Content-Type": file.mime, "Content-Length": file.bytes, "Content-Disposition": `${ticket.disposition}; filename="${safe}"; filename*=UTF-8''${encodeURIComponent(file.filename)}`, "Content-Security-Policy": "default-src 'none'; sandbox" } });
  } catch { return failed("FILE_UNAVAILABLE", 404); }
}
