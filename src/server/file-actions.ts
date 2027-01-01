"use server";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { identity, roleUrl, limit } from "./auth";
import { reserveFileSchema, fileScopeSchema, reserveFile, readPrivateFile, fileStatus, cancelFile, setLogo } from "./db/files";
import { withLocalTransaction } from "./db/local";
import { downloadTicket } from "./files/tickets";
import { fileLimit } from "./files/private-storage";

export async function reserveUpload(raw: unknown) {
  const parsed = reserveFileSchema.safeParse(raw);
  if (!parsed.success) return { ok: false as const, message: "Check the file name, type and size." };
  const p = parsed.data;
  try {
    const user = await identity(new Headers(await headers()));
    if (!user?.consent || (user.enrolled && !user.challenged)) return { ok: false as const, message: "Sign in and complete security verification." };
    if (Number(p.byteLength) > fileLimit()) return { ok: false as const, message: "File exceeds the configured limit. Use an external link for larger assets." };
    if (!(await limit("file-reserve:" + user.actorId, 60, 10))) return { ok: false as const, message: "Please wait before reserving another file." };
    const attachment = await withLocalTransaction(roleUrl("business"), { orgId: p.orgId, projectId: p.projectId, actorId: user.actorId, sessionId: user.sessionId, portal: "agency" }, tx => reserveFile(tx, p));
    return { ok: true as const, attachment, upload: { method: "PUT", path: "/api/v1/files/" + attachment.id + "/content?" + new URLSearchParams({ orgId: p.orgId, reservationId: attachment.reservationId, ...(p.projectId ? { projectId: p.projectId } : {}) }), expiresAt: attachment.expiresAt, requiredHeaders: { "Content-Type": p.claimedMime } } };
  } catch (error) {
    const cause = error instanceof Error ? error.cause ?? error : error;
    const code = cause instanceof Error ? cause.message : "";
    return { ok: false as const, message: code === "CAPACITY_UNAVAILABLE" ? "Local preview storage capacity reached." : code === "QUOTA_EXCEEDED" ? "Storage quota reached." : code === "SUBSCRIPTION_RESTRICTED" ? "New uploads are unavailable under the current subscription policy." : "File reservation unavailable. Check your access and try again." };
  }
}
export async function requestDownload(raw: unknown) {
  const parsed = fileScopeSchema.extend({ disposition: z.enum(["attachment", "inline"]) }).safeParse(raw);
  if (!parsed.success) return { ok: false as const, message: "Invalid download request." };
  const p = parsed.data;
  try {
    const user = await identity(new Headers(await headers()));
    if (!user?.consent || (user.enrolled && !user.challenged)) throw Error("Unauthorized");
    const file = await withLocalTransaction(roleUrl(p.portal === "client" ? "client" : "business"), { orgId: p.orgId, projectId: p.projectId, actorId: user.actorId, sessionId: user.sessionId, portal: p.portal }, tx => readPrivateFile(tx, p));
    const disposition = p.disposition === "inline" && ["image/png", "image/jpeg", "image/webp", "image/gif"].includes(file.mime) ? "inline" : "attachment";
    return { ok: true as const, ...downloadTicket(p, user.actorId, user.sessionId, file.digest, disposition), filename: file.filename, mediaType: file.mime, disposition };
  } catch { return { ok: false as const, message: "The file is unavailable or has not passed scanning." }; }
}
export async function getUploadStatus(raw: unknown) {
  const parsed=fileScopeSchema.safeParse(raw);
  if(!parsed.success||parsed.data.portal!=="agency")return {ok:false as const,message:"Invalid upload reference."};
  const p=parsed.data;
  try{
    const user=await identity(new Headers(await headers()));if(!user?.consent||(user.enrolled&&!user.challenged))throw Error("Unauthorized");
    if(!(await limit("file-status:"+user.actorId,60,60)))throw Error("Rate limited");
    const attachment=await withLocalTransaction(roleUrl("business"),{orgId:p.orgId,projectId:p.projectId,actorId:user.actorId,sessionId:user.sessionId,portal:"agency"},tx=>fileStatus(tx,p));
    return {ok:true as const,attachment};
  }catch{return {ok:false as const,message:"Upload status unavailable."};}
}
export async function cancelUpload(raw:unknown){
  const parsed=fileScopeSchema.extend({reason:z.string().trim().min(1).max(500),intent:z.uuid()}).safeParse(raw);
  if(!parsed.success||parsed.data.portal!=="agency")return {ok:false as const,message:"Invalid cancellation request."};
  const p=parsed.data;
  try{const user=await identity(new Headers(await headers()));if(!user?.consent||(user.enrolled&&!user.challenged))throw Error("Unauthorized");
    if(!(await limit("secure:"+user.actorId,60,10)))throw Error("Rate limited");
    await withLocalTransaction(roleUrl("business"),{orgId:p.orgId,projectId:p.projectId,actorId:user.actorId,sessionId:user.sessionId,portal:"agency"},tx=>cancelFile(tx,p,p.reason,p.intent));
    return {ok:true as const,message:"Deletion queued. Storage is released after verified cleanup."};
  }catch{return {ok:false as const,message:"Cannot remove this file while it is referenced or unavailable."};}
}
export async function chooseOrganizationLogo(raw:unknown){
  const parsed=z.object({orgId:z.uuid(),attachmentId:z.uuid(),intent:z.uuid()}).strict().safeParse(raw);
  if(!parsed.success)return {ok:false as const,message:"Invalid logo request."};
  const p=parsed.data;
  try{const user=await identity(new Headers(await headers()));if(!user?.consent||(user.enrolled&&!user.challenged))throw Error("Unauthorized");
    if(!(await limit("secure:"+user.actorId,60,10)))throw Error("Rate limited");
    await withLocalTransaction(roleUrl("business"),{orgId:p.orgId,actorId:user.actorId,sessionId:user.sessionId,portal:"agency"},tx=>setLogo(tx,p.orgId,p.attachmentId,p.intent));
    revalidatePath("/agency/settings/organization");revalidatePath("/agency/dashboard");return {ok:true as const,message:"Organization logo saved."};
  }catch{return {ok:false as const,message:"Logo could not be saved. A clean scan and current administrator access are required."};}
}
