"use server";
import {headers} from "next/headers";
import {revalidatePath} from "next/cache";
import {identity,limit,roleUrl} from "./auth";
import {withLocalTransaction} from "./db/local";
import {scopeCommandSchema,decisionSchema} from "./db/scope-contract";
import {scopeCommand,decideScope} from "./db/scopes";
function message(error:unknown){
 const cause=error instanceof Error?error.cause??error:error;
 const codes:Record<string,string>={FORBIDDEN:"You do not have permission for this action.",STALE_STATE:"The draft changed. Refresh before saving.",STALE_VERSION:"The version or review changed. Refresh before continuing.",CHANGE_CONFLICT:"A pending proposal changed. Review it before publishing.",APPROVER_REQUIRED:"Designate a current commercial approver first.",INCOMPLETE_SCOPE:"Complete scope, exclusions, agreed dates and acceptance criteria before publishing.",RESTRICTED:"The current project or subscription does not permit this operation.",IDEMPOTENCY_CONFLICT:"This request conflicts with an earlier attempt.",ACKNOWLEDGEMENT_REQUIRED:"Confirm the exact published scope terms before approval.",ALREADY_DECIDED:"This review has already been closed.",INVALID_REFERENCE:"A deliverable reference changed or is outside this project.",DOCUMENT_TOO_LARGE:"The saved scope exceeds the local document limit.",INVALID_INPUT:"Check the scope fields and limits."};
 return codes[cause instanceof Error?cause.message:""]??"The request could not be confirmed. Refresh or retry the same action.";
}
function refresh(projectId:string){for(const portal of ["agency","client"])for(const path of ["/dashboard","/projects/"+projectId,"/projects/"+projectId+"/scope","/notifications"])revalidatePath("/"+portal+path);}
export async function changeScope(input:unknown){
 const parsed=scopeCommandSchema.safeParse(input);if(!parsed.success)return {ok:false as const,message:"Check the scope fields and document size."};const p=parsed.data;
 try{const user=await identity(new Headers(await headers()));if(!user?.consent||(user.enrolled&&!user.challenged))throw Error("FORBIDDEN");if(!(await limit("secure:"+user.actorId,60,10)))return {ok:false as const,message:"Please wait before making another change."};
  const id=await withLocalTransaction(roleUrl("business"),{actorId:user.actorId,sessionId:user.sessionId,orgId:p.orgId,projectId:p.projectId,portal:"agency"},tx=>scopeCommand(tx,p));refresh(p.projectId);
  return {ok:true as const,id,message:p.op==="publish"?"Proposal published. Approval notification queued.":p.op==="withdraw"?"Proposal withdrawn.":"Draft saved."};
 }catch(error){return {ok:false as const,message:message(error)};}
}
export async function submitScopeDecision(input:unknown){
 const parsed=decisionSchema.safeParse(input);if(!parsed.success)return {ok:false as const,message:"Explicit acknowledgement or a reason is required."};const p=parsed.data;
 try{const user=await identity(new Headers(await headers()));if(!user?.consent||(user.enrolled&&!user.challenged))throw Error("FORBIDDEN");if(!(await limit("secure:"+user.actorId,60,10)))return {ok:false as const,message:"Please wait before retrying."};
  const id=await withLocalTransaction(roleUrl("client"),{actorId:user.actorId,sessionId:user.sessionId,orgId:p.orgId,projectId:p.projectId,portal:"client"},tx=>decideScope(tx,p));refresh(p.projectId);return {ok:true as const,id,message:"Your decision was recorded."};
 }catch(error){return {ok:false as const,message:message(error)};}
}
