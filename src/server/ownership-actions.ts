"use server";
import {headers} from "next/headers";
import {revalidatePath} from "next/cache";
import {identity,limit,roleUrl} from "./auth";
import {dispatchLocalJobs} from "./jobs/local-dispatch";
import {withLocalTransaction} from "./db/local";
import {transferCommandSchema} from "./db/ownership-contract";
import {commandOwnership} from "./db/ownership";

export async function manageOwnership(input:unknown):Promise<{ok:boolean;message:string;sessionRevoked?:boolean}> {
  const parsed=transferCommandSchema.safeParse(input);
  if(!parsed.success)return {ok:false,message:"Select a valid recipient or ownership offer."};
  const command=parsed.data;
  try {
    const user=await identity(new Headers(await headers()));
    if(!user?.consent||!user.enrolled||!user.challenged||!user.recent)
      return {ok:false,message:"Complete MFA enrollment if required, then sign out and sign in with fresh MFA."};
    if(!(await limit("secure:"+user.actorId,60,10))) return {ok:false,message:"Too many sensitive requests. Please wait before retrying."};
    const result=await withLocalTransaction(roleUrl("business"),{
      actorId:user.actorId,sessionId:user.sessionId,portal:"agency",orgId:command.orgId,
    },tx=>commandOwnership(tx,command));
    if(!result.sessionRevoked){
      revalidatePath("/agency/settings/team");
      revalidatePath("/agency/settings/organization");
      revalidatePath("/agency/dashboard");
    }
    const delivery=await dispatchLocalJobs({targetId:result.transferId}).catch(()=>null);
    if(result.notify){return {ok:true,message:delivery?.completed?"Ownership offer saved and sent to the local mail sink.":"Ownership offer saved. Notification delivery is queued."};}
    return {ok:true,sessionRevoked:result.sessionRevoked,message:result.state==="accepted"?"Ownership transferred. Sign in again to use the updated role.":result.state==="revoked"?"Ownership offer cancelled.":"Ownership offer saved."};
  }catch(error){
    const cause=error instanceof Error?error.cause??error:error;
    const message=cause instanceof Error?cause.message:"";
    const messages:Record<string,string>={
      FORBIDDEN:"You are not authorized to manage this ownership offer.",
      "Scope unavailable for the current session":"You are not authorized to manage this organization.",
      REAUTH_REQUIRED:"Sign in again with fresh MFA to complete the transfer.",
      INVALID_RECIPIENT:"Choose an enabled agency member who is not already an owner.",
      TRANSFER_PENDING:"An ownership offer is already pending.",
      STALE_OFFER:"The offer or membership authority has changed. Ask an owner for a new offer.",
      EXPIRED:"The offer expired. Ask an owner for a new offer.",
      SUBSCRIPTION_RESTRICTED:"This ownership action is unavailable under the current subscription policy.",
      IDEMPOTENCY_CONFLICT:"This attempt conflicts with an earlier request. Refresh and retry.",
    };
    return {ok:false,message:messages[message]??"The ownership action could not be completed. Refresh to check the offer."};
  }
}
