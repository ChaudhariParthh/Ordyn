"use server";
import {headers} from "next/headers";
import {revalidatePath} from "next/cache";
import {z} from "zod";
import {sql} from "drizzle-orm";
import {identity,limit,roleUrl} from "./auth";
import {withLocalTransaction} from "./db/local";
import {submissionCommandSchema,submissionDecisionSchema} from "./db/submission-contract";
import {correctionCommandSchema,correctionDecisionSchema} from "./db/correction-contract";
import {feedbackCommandSchema,revisionCommandSchema} from "./db/revision-contract";
import {submissionCommand,decideSubmission} from "./db/submissions";
import {correctionCommand,decideCorrection} from "./db/corrections";
import {addFeedback,revisionCommand} from "./db/revisions";
const commandSchema=z.discriminatedUnion("kind",[
 z.object({kind:z.literal("submission"),payload:submissionCommandSchema}),
 z.object({kind:z.literal("submissionDecision"),payload:submissionDecisionSchema}),
 z.object({kind:z.literal("correction"),payload:correctionCommandSchema}),
 z.object({kind:z.literal("correctionDecision"),payload:correctionDecisionSchema}),
 z.object({kind:z.literal("revision"),payload:revisionCommandSchema}),
 z.object({kind:z.literal("feedback"),portal:z.enum(["agency","client"]),payload:feedbackCommandSchema}),
]);
export async function deliveryAction(raw:unknown){
 const parsed=commandSchema.safeParse(raw);if(!parsed.success)return {ok:false as const,message:"Check the required fields and limits."};
 const command=parsed.data,p=command.payload;
 const portal=command.kind==="submissionDecision"||command.kind==="correctionDecision"||command.kind==="feedback"&&command.portal==="client"?"client":"agency";
 try{
  const user=await identity(new Headers(await headers()));if(!user?.consent||(user.enrolled&&!user.challenged))throw Error("FORBIDDEN");
  if(!(await limit("secure:"+user.actorId,60,10)))return {ok:false as const,message:"Please wait before making another change."};
  const id=await withLocalTransaction(roleUrl(portal==="client"?"client":"business"),{orgId:p.orgId,projectId:p.projectId,actorId:user.actorId,sessionId:user.sessionId,portal},tx=>{
   switch(command.kind){
    case "submission":return submissionCommand(tx,command.payload);
    case "submissionDecision":return decideSubmission(tx,command.payload);
    case "correction":return correctionCommand(tx,command.payload);
    case "correctionDecision":return decideCorrection(tx,command.payload);
    case "revision":return revisionCommand(tx,command.payload);
    case "feedback":return addFeedback(tx,command.payload);
   }
  });
  for(const audience of ["agency","client"])for(const path of ["/dashboard","/notifications","/projects/"+p.projectId,"/projects/"+p.projectId+"/deliverables"])revalidatePath("/"+audience+path);
  return {ok:true as const,id,message:command.kind==="submissionDecision"||command.kind==="correctionDecision"?"Decision recorded.":command.kind==="feedback"?"Feedback recorded.":"Saved."};
 }catch(error){
  const cause=error instanceof Error?error.cause??error:error;
  const messages:Record<string,string>={FORBIDDEN:"You do not have permission for this action.",STALE_STATE:"The record changed. Refresh and review it.",STALE_VERSION:"The version is no longer current.",FILE_NOT_CLEAN:"Every private asset must pass scanning before publication.",APPROVER_REQUIRED:"Designate an authorized deliverable approver first.",CHANGE_CONFLICT:"The review or feedback changed. Refresh before proceeding.",ALLOWANCE_EXHAUSTED:"No included revisions remain. Consider remediation or an approved change order.",RESTRICTED:"The current project or subscription restricts this operation.",INVALID_REFERENCE:"Choose records within this project.",ACKNOWLEDGEMENT_REQUIRED:"Confirm the exact displayed terms.",ALREADY_DECIDED:"The record is already closed.",IDEMPOTENCY_CONFLICT:"The retry conflicts with the previous request.",INVALID_INPUT:"Check the required fields and limits."};
  return {ok:false as const,message:messages[cause instanceof Error?cause.message:""]??"The result could not be confirmed. Refresh or retry the same action."};
 }
}

export async function remindReview(raw:unknown){
 const parsed=z.object({orgId:z.uuid(),projectId:z.uuid(),reviewId:z.uuid(),intent:z.uuid()}).strict().safeParse(raw);if(!parsed.success)return {ok:false as const,message:"Invalid review reference."};
 const p=parsed.data;
 try{
  const user=await identity(new Headers(await headers()));if(!user?.consent||(user.enrolled&&!user.challenged))throw Error("FORBIDDEN");
  if(!(await limit("review-reminder:"+user.actorId,60,5)))return {ok:false as const,message:"Please wait before sending more reminders."};
  await withLocalTransaction(roleUrl("business"),{orgId:p.orgId,projectId:p.projectId,actorId:user.actorId,sessionId:user.sessionId,portal:"agency"},tx=>tx.execute(sql`select ordyn_private.remind_review(${p.orgId}::uuid,${p.projectId}::uuid,${p.reviewId}::uuid,${p.intent}::uuid)`));
  return {ok:true as const,message:"Reminder recorded. Email delivery respects the recipient's preference."};
 }catch{return {ok:false as const,message:"The review is unavailable, expired, or lacks a current approver."};}
}
