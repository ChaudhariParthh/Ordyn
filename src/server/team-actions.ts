"use server";

import { createHash, createHmac } from "node:crypto";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { identity, limit, roleUrl } from "./auth";
import {dispatchLocalJobs} from "./jobs/local-dispatch";
import { withLocalTransaction } from "./db/local";
import { invitationCommandSchema, memberCommandSchema } from "./db/team-contract";
import { commandInvitation, commandMember } from "./db/team";

export async function manageInvitation(input: unknown): Promise<{ok:boolean;message:string}> {
  const parsed=invitationCommandSchema.safeParse(input);
  if (!parsed.success) return {ok:false,message:"Check the invitation email and role."};
  const command=parsed.data;
  try {
    const user=await identity(new Headers(await headers()));
    if (!user?.consent || !user.challenged) return {ok:false,message:"Sign in and complete security verification."};
    if (!(await limit("team-invite:"+user.actorId,60,5))) return {ok:false,message:"Too many invitation requests. Please wait a minute."};
    const secret=process.env.BETTER_AUTH_SECRET;
    if (!secret || secret.length<32) throw Error("Missing configuration");
    const token=command.op==="revoke"?null:createHmac("sha256",secret)
      .update(JSON.stringify(["ordyn.agency-invitation.v1",user.actorId,command.orgId,command.intent])).digest("base64url");
    const result=await withLocalTransaction(roleUrl("business"),{
      actorId:user.actorId,sessionId:user.sessionId,portal:"agency",orgId:command.orgId,
    },tx=>commandInvitation(tx,command,token?createHash("sha256").update(token).digest():null));
    revalidatePath("/agency/settings/team");
    revalidatePath("/agency/settings/billing");
    if (result.deliver && token) {
      const delivery=await dispatchLocalJobs({targetId:result.id}).catch(()=>null);
      return {ok:true,message:delivery?.completed?"Invitation saved and sent to the local mail sink.":"Invitation saved. Delivery is queued or previously recorded."};
    }
    return {ok:true,message:command.op==="revoke"?"Invitation closed. Reserved capacity released.":"Invitation already processed; no additional email was sent."};
  } catch(error) {
    const cause=error instanceof Error?error.cause??error:error;
    const message=cause instanceof Error?cause.message:"";
    const errors:Record<string,string> = {
      QUOTA_EXCEEDED:"Agency seat limit reached. Free a seat before inviting another member.",
      SUBSCRIPTION_RESTRICTED:"New invitations are unavailable while the subscription is restricted.",
      DUPLICATE_REFERENCE:"An invitation or membership already exists for this address.",
      IDEMPOTENCY_CONFLICT:"This request conflicts with a previous attempt. Refresh before retrying.",
      INVITATION_UNAVAILABLE:"This invitation is no longer available for that action.",
      FORBIDDEN:"You cannot manage invitations in this organization.",
      "Scope unavailable for the current session":"You cannot manage invitations in this organization.",
    };
    return {ok:false,message:errors[message]??"The invitation could not be processed. Refresh to check its current status."};
  }
}

export async function manageMember(input:unknown):Promise<{ok:boolean;message:string;sessionRevoked?:boolean}> {
  const parsed=memberCommandSchema.safeParse(input);
  if (!parsed.success) return {ok:false,message:"Check the role or removal reason."};
  const command=parsed.data;
  try {
    const user=await identity(new Headers(await headers()));
    if(!user?.consent||!user.challenged||!user.recent)
      return {ok:false,message:"Sign out and sign in again with MFA to confirm this sensitive change."};
    if(!(await limit("secure:"+user.actorId,60,10))) return {ok:false,message:"Too many sensitive requests. Please wait before retrying."};
    const result=await withLocalTransaction(roleUrl("business"),{actorId:user.actorId,sessionId:user.sessionId,portal:"agency",orgId:command.orgId},tx=>commandMember(tx,command));
    if(!result.sessionRevoked) {
      revalidatePath("/agency/settings/team");
      revalidatePath("/agency/settings/billing");
      revalidatePath("/agency/dashboard");
    }
    return {ok:true,sessionRevoked:result.sessionRevoked,message:command.op==="restore"?"Membership restored. Project assignments remain revoked.":command.op==="revoke"?"Member removed. Access revoked and seat released.":"Role changed. Existing sessions have been revoked."};
  }catch(error){
    const cause=error instanceof Error?error.cause??error:error;
    const message=cause instanceof Error?cause.message:"";
    const messages:Record<string,string>={
      FORBIDDEN:"You are not authorized to change this member.",
      "Scope unavailable for the current session":"You are not authorized to manage this organization.",
      REAUTH_REQUIRED:"Sign out and sign in again with MFA to confirm this sensitive change.",
      STALE_STATE:"This membership changed. Refresh the team before retrying.",
      IDEMPOTENCY_CONFLICT:"This save attempt conflicts with an earlier request. Refresh the team.",
      LAST_OWNER:"The organization must retain an enabled owner.",
      ACCOUNTABLE_MANAGER:"Assign a replacement manager for active projects before changing this membership.",
      SUBSCRIPTION_RESTRICTED:"This membership change is unavailable under the current subscription policy.",
      NO_CHANGE:"The selected role is already assigned.",
      QUOTA_EXCEEDED:"Agency seat limit reached.",
      ACCOUNT_UNAVAILABLE:"The account must be active and verified, with MFA enabled for administrators.",
      CLIENT_ACCESS_CONFLICT:"Existing client access must be resolved before restoring agency membership.",
    };
    return {ok:false,message:messages[message]??"The membership could not be updated. Refresh to check the current state."};
  }
}
