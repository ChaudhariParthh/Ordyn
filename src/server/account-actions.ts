"use server";

import {drizzle} from "drizzle-orm/node-postgres";
import {headers} from "next/headers";
import {revalidatePath} from "next/cache";
import {db,identity,limit} from "./auth";
import {accountUpdateSchema,type AccountPreferences} from "./db/account-contract";
import {updateAccountPreferences} from "./db/account-preferences";

export async function saveAccountPreferences(input:unknown):Promise<{ok:true;settings:AccountPreferences}|{ok:false;message:string}> {
  const parsed=accountUpdateSchema.safeParse(input);
  if(!parsed.success)return {ok:false,message:"Check your display name and preferences."};
  try {
    const user=await identity(new Headers(await headers()));
    if(!user?.consent||(user.enrolled&&!user.challenged))return {ok:false,message:"Sign in and complete security verification."};
    if(!(await limit("secure:"+user.actorId,60,10)))return {ok:false,message:"Too many requests. Please wait before retrying."};
    const settings=await updateAccountPreferences(drizzle(db()),user.actorId,user.sessionId,parsed.data);
    revalidatePath("/account");
    return {ok:true,settings};
  }catch(error){
    const cause=error instanceof Error?error.cause??error:error;
    const message=cause instanceof Error?cause.message:"";
    const messages:Record<string,string>={
      FORBIDDEN:"Complete your account security verification before changing preferences.",
      STALE_STATE:"Your settings changed. Refresh this page before saving again.",
      IDEMPOTENCY_CONFLICT:"This request conflicts with an earlier save. Refresh to continue.",
    };
    return {ok:false,message:messages[message]??"Preferences could not be saved. Retry the same request or refresh to check your settings."};
  }
}
