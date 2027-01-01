"use server";
import {createHash,createHmac} from "node:crypto";
import {headers} from "next/headers";
import {revalidatePath} from "next/cache";
import {identity,limit,roleUrl} from "./auth";
import {dispatchLocalJobs} from "./jobs/local-dispatch";
import {withLocalTransaction} from "./db/local";
import {directoryCreateSchema,directoryUpdateSchema,participantCommandSchema,clientAccessCommandSchema} from "./db/directory-contract";
import {createDirectoryRecord,updateDirectoryRecord,manageParticipant,commandClientAccess} from "./db/directory";
export async function createDirectoryItem(input:unknown):Promise<{ok:boolean;message:string;id?:string}>{
  const parsed=directoryCreateSchema.safeParse(input);
  if(!parsed.success)return {ok:false,message:"Check the required fields, email address and dates."};
  const command=parsed.data;
  try{
    const user=await identity(new Headers(await headers()));
    if(!user?.consent||(user.enrolled&&!user.challenged))return {ok:false,message:"Sign in and complete security verification."};
    if(!(await limit("secure:"+user.actorId,60,10)))return {ok:false,message:"Too many requests. Please wait before retrying."};
    const id=await withLocalTransaction(roleUrl("business"),{actorId:user.actorId,sessionId:user.sessionId,orgId:command.orgId,portal:"agency"},tx=>createDirectoryRecord(tx,command));
    for(const path of ["/agency/clients","/agency/projects","/agency/dashboard","/agency/settings/billing"])revalidatePath(path);
    return {ok:true,id,message:command.op==="clients.create"?"Client created.":"Project created."};
  }catch(error){
    const cause=error instanceof Error?error.cause??error:error;
    const messages:Record<string,string>={FORBIDDEN:"You cannot create this record in the selected workspace.",SUBSCRIPTION_RESTRICTED:"New records are unavailable under the current subscription policy.",QUOTA_EXCEEDED:"Project limit reached. Contact your administrator.",IDEMPOTENCY_CONFLICT:"This request conflicts with an earlier attempt. Refresh and try again.",INVALID_INPUT:"Check the submitted fields."};
    return {ok:false,message:messages[cause instanceof Error?cause.message:""]??"The record could not be created. Refresh to check its current status."};
  }
}

export async function updateDirectoryItem(input:unknown):Promise<{ok:boolean;message:string}>{
 const parsed=directoryUpdateSchema.safeParse(input);
 if(!parsed.success)return {ok:false,message:"Check the submitted fields and reason."};
 const command=parsed.data;
 try{
  const user=await identity(new Headers(await headers()));
  if(!user?.consent||(user.enrolled&&!user.challenged))return {ok:false,message:"Sign in and complete security verification."};
  if(!(await limit("secure:"+user.actorId,60,10)))return {ok:false,message:"Too many requests. Please wait before retrying."};
  await withLocalTransaction(roleUrl("business"),{actorId:user.actorId,sessionId:user.sessionId,orgId:command.orgId,portal:"agency"},tx=>updateDirectoryRecord(tx,command));
  for(const path of ["/agency/clients","/agency/projects","/agency/dashboard",(command.op.startsWith("clients.")?"/agency/clients/":"/agency/projects/")+command.id])revalidatePath(path);
  return {ok:true,message:"Record updated."};
 }catch(error){
  const cause=error instanceof Error?error.cause??error:error;
  const messages:Record<string,string>={FORBIDDEN:"You cannot update this record.",STALE_STATE:"This record changed. Refresh before retrying.",SUBSCRIPTION_RESTRICTED:"Changes are unavailable under the current subscription policy.",UNRESOLVED_WORK:"Resolve active project work before archiving this client.",CURRENCY_FROZEN:"The project currency is frozen.",IDEMPOTENCY_CONFLICT:"This request conflicts with an earlier attempt.",INVALID_INPUT:"Check the submitted fields and current status."};
  return {ok:false,message:messages[cause instanceof Error?cause.message:""]??"The update could not be confirmed. Refresh before retrying."};
 }
}

export async function changeParticipant(input:unknown):Promise<{ok:boolean;message:string}>{
 const parsed=participantCommandSchema.safeParse(input);
 if(!parsed.success)return {ok:false,message:"Check the participant details and reason."};
 const command=parsed.data;
 try{
  const user=await identity(new Headers(await headers()));
  if(!user?.consent||(user.enrolled&&!user.challenged))return {ok:false,message:"Sign in and complete security verification."};
  if(!(await limit("secure:"+user.actorId,60,10)))return {ok:false,message:"Too many requests. Please wait before retrying."};
  await withLocalTransaction(roleUrl("business"),{actorId:user.actorId,sessionId:user.sessionId,orgId:command.orgId,portal:"agency",...("projectId" in command?{projectId:command.projectId}:{})},tx=>manageParticipant(tx,command));
  revalidatePath("projectId" in command?"/agency/projects/"+command.projectId:"/agency/clients/"+command.clientId);
  return {ok:true,message:"Participant updated."};
 }catch(error){
  const cause=error instanceof Error?error.cause??error:error;
  const messages:Record<string,string>={FORBIDDEN:"You cannot make this change.",STALE_STATE:"This assignment changed. Refresh before retrying.",SUBSCRIPTION_RESTRICTED:"New assignments are unavailable under the current subscription policy.",REAUTH_REQUIRED:"Sign out and sign in again to confirm this authority change.",IDENTITY_LINKED:"A linked contact email cannot be changed. Revoke and invite the correct identity.",DUPLICATE_REFERENCE:"This contact already exists.",IDEMPOTENCY_CONFLICT:"This request conflicts with an earlier attempt.",INVALID_INPUT:"Check the submitted details."};
  return {ok:false,message:messages[cause instanceof Error?cause.message:""]??"The change could not be confirmed. Refresh before retrying."};
 }
}

export async function changeClientAccess(input:unknown):Promise<{ok:boolean;message:string}>{
 const parsed=clientAccessCommandSchema.safeParse(input);
 if(!parsed.success)return {ok:false,message:"Check the contact and role."};
 const c=parsed.data;
 try{
  const user=await identity(new Headers(await headers()));if(!user?.consent||(user.enrolled&&!user.challenged))return {ok:false,message:"Sign in and complete security verification."};
  if(!(await limit("team-invite:"+user.actorId,60,5)))return {ok:false,message:"Too many invitation requests. Please wait before retrying."};
  const secret=process.env.BETTER_AUTH_SECRET;if(!secret||secret.length<32)throw Error("Missing configuration");
  const token=c.op==="invite"||c.op==="resend"?createHmac("sha256",secret).update(JSON.stringify(["ordyn.client-invitation.v1",user.actorId,c.orgId,c.projectId,c.intent])).digest("base64url"):null;
  const result=await withLocalTransaction(roleUrl("business"),{actorId:user.actorId,sessionId:user.sessionId,orgId:c.orgId,projectId:c.projectId,portal:"agency"},tx=>commandClientAccess(tx,c,token?createHash("sha256").update(token).digest():null));
  revalidatePath("/agency/projects/"+c.projectId);
  if(result.deliver&&token){
   const delivery=await dispatchLocalJobs({targetId:result.id}).catch(()=>null);
   return {ok:true,message:delivery?.completed?"Invitation saved and sent to the local mail sink.":"Invitation saved. Delivery is queued or previously recorded."};
  }
  return {ok:true,message:"Project access updated."};
 }catch(error){const cause=error instanceof Error?error.cause??error:error;const messages:Record<string,string>={FORBIDDEN:"You cannot manage this project contact.",STALE_STATE:"This invitation or assignment changed. Refresh before retrying.",DUPLICATE_REFERENCE:"This contact already has a pending invitation or access.",SUBSCRIPTION_RESTRICTED:"New access is unavailable under the current project or subscription policy.",IDEMPOTENCY_CONFLICT:"This request conflicts with an earlier attempt.",INVALID_INPUT:"Check the request details."};return {ok:false,message:messages[cause instanceof Error?cause.message:""]??"The request could not be confirmed. Refresh before retrying."};}
}
