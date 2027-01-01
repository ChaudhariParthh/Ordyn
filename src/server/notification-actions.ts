"use server";
import {headers} from "next/headers";
import {revalidatePath} from "next/cache";
import {identity,roleUrl,limit} from "./auth";
import {withLocalTransaction} from "./db/local";
import {markSchema,markNotification} from "./db/notifications";
export async function updateNotification(input:unknown):Promise<{ok:boolean;message:string;count?:number}>{
 const parsed=markSchema.safeParse(input);if(!parsed.success)return {ok:false,message:"Invalid notification request."};
 const p=parsed.data;
 try{
  const user=await identity(new Headers(await headers()));if(!user?.consent||(user.enrolled&&!user.challenged))return {ok:false,message:"Sign in to update notifications."};
  if(!(await limit("notification:"+user.actorId,60,10)))return {ok:false,message:"Please wait before updating more notifications."};
  const count=await withLocalTransaction(roleUrl(p.portal==="client"?"client":"business"),{actorId:user.actorId,sessionId:user.sessionId,orgId:p.orgId,portal:p.portal},tx=>markNotification(tx,p));
  revalidatePath("/"+p.portal+"/notifications");revalidatePath("/"+p.portal+"/dashboard");
  return {ok:true,message:count?"Notification status updated.":"Notifications are already up to date.",count};
 }catch{return {ok:false,message:"Notification unavailable or your access changed. Refresh and try again."};}
}
