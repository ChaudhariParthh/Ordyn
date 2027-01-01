import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
export const mimeType = z.enum(["image/png", "image/jpeg", "image/webp", "image/gif", "application/pdf", "text/plain", "text/csv", "application/zip", "video/mp4", "video/webm"]);
export const digestSchema = z.string().regex(/^[a-f0-9]{64}$/);
const bytesSchema = z.string().regex(/^[1-9][0-9]{0,7}$/);
export const reserveFileSchema = z.object({ orgId: z.uuid(), projectId: z.uuid().optional(), submissionId: z.uuid().optional(), purpose: z.enum(["submission", "organization_logo"]), filename: z.string().min(1).max(255).refine(value=>!value.includes("/")&&!value.includes("\\")&&![...value].some(c=>c.charCodeAt(0)<32)), byteLength: bytesSchema, claimedMime: mimeType, expectedDigest: digestSchema.optional(), visibility: z.enum(["internal", "shared"]), intent: z.uuid() }).strict();
export const fileScopeSchema = z.object({ orgId: z.uuid(), projectId: z.uuid().optional(), attachmentId: z.uuid(), portal: z.enum(["agency", "client"]) });
export const reserveResultSchema = z.object({ id: z.uuid(), reservationId: z.uuid(), expiresAt: z.string(), state: z.string(), declaredBytes: bytesSchema, filename: z.string() });
export const uploadBindingSchema = z.object({ id: z.uuid(), key: z.string(), declaredBytes: bytesSchema, mime: mimeType, digest: digestSchema.nullable(), state: z.string(), jobId: z.uuid().nullable(), expiresAt: z.string() });
export const cleanBindingSchema = z.object({ id: z.uuid(), key: z.string(), digest: digestSchema, bytes: bytesSchema, mime: mimeType, filename: z.string() });
type Executor = { execute(statement: SQL): PromiseLike<{ rows: readonly Record<string, unknown>[] }> };
export async function reserveFile(tx: Executor, raw: z.infer<typeof reserveFileSchema>) {
  const p = reserveFileSchema.parse(raw);
  const result = await tx.execute(sql`select ordyn_private.reserve_file(${p.orgId}::uuid,${p.projectId ?? null}::uuid,${p.submissionId ?? null}::uuid,${p.purpose},${p.filename},${p.byteLength}::bigint,${p.claimedMime},${p.expectedDigest ? Buffer.from(p.expectedDigest, "hex") : null},${p.visibility},${p.intent}::uuid) as result`);
  return reserveResultSchema.parse(result.rows[0]?.result);
}
export async function uploadBinding(tx: Executor, p: z.infer<typeof fileScopeSchema>, reservation: string) {
  const result = await tx.execute(sql`select ordyn_private.upload_binding(${p.orgId}::uuid,${p.projectId ?? null}::uuid,${p.attachmentId}::uuid,${reservation}::uuid) as result`);
  return uploadBindingSchema.parse(result.rows[0]?.result);
}
export async function finishUpload(tx: Executor, p: z.infer<typeof fileScopeSchema>, reservation: string, intent: string, verified: { bytes: number; mime: string; digest: string }) {
  const result = await tx.execute(sql`select ordyn_private.finish_upload(${p.orgId}::uuid,${p.projectId ?? null}::uuid,${p.attachmentId}::uuid,${reservation}::uuid,${verified.bytes}::bigint,${verified.mime},${Buffer.from(verified.digest, "hex")},${intent}::uuid) as result`);
  return z.object({ id: z.uuid(), jobId: z.uuid(), state: z.string() }).parse(result.rows[0]?.result);
}
export async function readPrivateFile(tx: Executor, p: z.infer<typeof fileScopeSchema>, audit=false) {
  return cleanBindingSchema.parse((await tx.execute(sql`select ${audit?sql`ordyn_private.audit_private_download`:sql`ordyn_private.read_private_file`}(${p.orgId}::uuid,${p.projectId ?? null}::uuid,${p.attachmentId}::uuid) as result`)).rows[0]?.result);
}
export async function fileStatus(tx: Executor, p: z.infer<typeof fileScopeSchema>) {
  return z.object({ id:z.uuid(), state:z.string(), filename:z.string(), declaredBytes:bytesSchema, verifiedBytes:z.string().nullable(), mime:mimeType.nullable(), createdAt:z.string() }).parse((await tx.execute(sql`select ordyn_private.file_status(${p.orgId}::uuid,${p.projectId??null}::uuid,${p.attachmentId}::uuid) as result`)).rows[0]?.result);
}
export async function cancelFile(tx: Executor,p:z.infer<typeof fileScopeSchema>,reason:string,intent:string) {
  return z.uuid().parse((await tx.execute(sql`select ordyn_private.cancel_file(${p.orgId}::uuid,${p.projectId??null}::uuid,${p.attachmentId}::uuid,${reason},${intent}::uuid) as id`)).rows[0]?.id);
}
export async function setLogo(tx:Executor,orgId:string,fileId:string,intent:string) {
  return z.uuid().parse((await tx.execute(sql`select ordyn_private.set_organization_logo(${orgId}::uuid,${fileId}::uuid,${intent}::uuid) as id`)).rows[0]?.id);
}

/** External assets are never fetched by the application. */
export const externalAssetUrlSchema=z.url({protocol:/^https?$/}).max(2048).refine(value=>{const url=new URL(value);return !url.username&&!url.password;},"Credentials are not allowed in external links");
