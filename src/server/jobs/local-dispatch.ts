import {createHash,createHmac,timingSafeEqual} from "node:crypto";
import {readFileSync} from "node:fs";
import {parseEnv} from "node:util";
import {Client} from "pg";
import {createTransport} from "nodemailer";
import {z} from "zod";
import { removePrivateObject, withObjectLock } from "../files/private-storage.ts";
const jobSchema=z.object({id:z.uuid(),org_id:z.uuid().nullable(),project_id:z.uuid().nullable(),kind:z.enum(["email","expiry","reconcile"]),lease_token:z.uuid()});
const mailSchema=z.discriminatedUnion("purpose",[
 z.object({purpose:z.literal("invitation"),email:z.email(),orgId:z.uuid(),projectId:z.uuid().nullable(),invitationKind:z.enum(["agency","client"]),intent:z.uuid(),actorId:z.string(),digest:z.string().regex(/^[a-f0-9]{64}$/)}),
 z.object({purpose:z.literal("ownership"),email:z.email(),orgId:z.uuid(),status:z.enum(["pending","accepted","revoked"])}),
 z.object({purpose:z.literal("notification"),email:z.email(),orgId:z.uuid(),audience:z.enum(["agency","client"]),type:z.enum(["invitation","review","decision","change","reminder","billing","retention","security"])}),
]);
export function localConfig(){
 const env={...parseEnv(readFileSync(".env","utf8")),...process.env};
 const dbEnv=parseEnv(readFileSync(".env.database.local","utf8"));
 const mode=env.ORDYN_AUTH_TEST==="1"?"TEST":"DEV",database=mode==="TEST"?"/ordyn_test":"/ordyn_local";
 const secret=env.BETTER_AUTH_SECRET,origin=env.APP_URL??"http://localhost:3000";
 if(!secret||secret.length<32||!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin))throw Error("Local job configuration unavailable");
 const smtp=Number(env.LOCAL_SMTP_PORT??51025),mailpit=new URL(env.LOCAL_MAILPIT_URL??"http://127.0.0.1:58025");
 if(!Number.isInteger(smtp)||smtp<1||smtp>65535||mailpit.protocol!=="http:"||!["localhost","127.0.0.1"].includes(mailpit.hostname)||mailpit.username||mailpit.password)throw Error("Local delivery configuration unavailable");
 const role=(name:"JOB_CLAIM"|"JOB_RUNTIME"|"AUTH_RUNTIME")=>{
  const key=`ORDYN_${mode}_${name}_URL`,raw=env[key]??dbEnv[key],url=new URL(raw??"");
  if(url.protocol!=="postgresql:"||url.host!=="127.0.0.1:55432"||url.pathname!==database||url.username!==`ordyn_${mode.toLowerCase()}_${name.toLowerCase()}`)throw Error("Local job role unavailable");
  return url.href;
 };
 return {secret,origin,smtp,mailpit,role};
}
function message(config:ReturnType<typeof localConfig>,raw:unknown){
 const mail=mailSchema.parse(raw);
 if(mail.purpose==="invitation"){
  const parts=mail.invitationKind==="agency"?["ordyn.agency-invitation.v1",mail.actorId,mail.orgId,mail.intent]:["ordyn.client-invitation.v1",mail.actorId,mail.orgId,mail.projectId,mail.intent];
  const token=createHmac("sha256",config.secret).update(JSON.stringify(parts)).digest("base64url");
  if(!timingSafeEqual(createHash("sha256").update(token).digest(),Buffer.from(mail.digest,"hex")))return null;
  return {to:mail.email,subject:mail.invitationKind==="agency"?"Your Ordyn agency invitation":"Your Ordyn project invitation",text:"You have been invited to an Ordyn workspace.\n\n"+config.origin+"/invite/"+token+"\n\nSign in with the invited email before the invitation expires."};
 }
 if(mail.purpose==="notification")return {to:mail.email,subject:"Ordyn "+mail.type+" notification",text:"You have a new Ordyn notification. Sign in to review your authorized records.\n\n"+config.origin+"/"+mail.audience+"/notifications?org="+encodeURIComponent(mail.orgId)};
 const subject=mail.status==="pending"?"Ordyn ownership transfer offer":mail.status==="accepted"?"Ordyn ownership transfer accepted":"Ordyn ownership transfer cancelled";
 return {to:mail.email,subject,text:subject+". Review your current organization access.\n\n"+config.origin+"/agency/settings/team?org="+encodeURIComponent(mail.orgId)};
}
async function delivered(config:ReturnType<typeof localConfig>,messageId:string){
 const url=new URL("/api/v1/search",config.mailpit);url.searchParams.set("query","message-id:"+messageId);
 const response=await fetch(url,{signal:AbortSignal.timeout(3000)});
 if(!response.ok)throw Error("Mail reconciliation unavailable");
 const data=z.object({messages:z.array(z.object({MessageID:z.string()}))}).parse(await response.json());
 return data.messages.some(m=>m.MessageID.replace(/[<>]/g,"")===messageId);
}
export async function dispatchLocalJobs({targetId,limit=5,kind:targetKind="email"}:{targetId?:string;limit?:number;kind?:"email"|"expiry"}={}){
 const config=localConfig(),claim=new Client({connectionString:config.role("JOB_CLAIM"),connectionTimeoutMillis:5000}),worker=new Client({connectionString:config.role("JOB_RUNTIME"),connectionTimeoutMillis:5000}),auth=new Client({connectionString:config.role("AUTH_RUNTIME"),connectionTimeoutMillis:5000});
 const summary={claimed:0,completed:0,retried:0,dead:0,cancelled:0,sent:0,deferred:0};
 try{
  await Promise.all([claim.connect(),worker.connect(),auth.connect()]);
  if(!targetId){await claim.query("select ordyn_private.enqueue_due_lifecycle($1)",[Math.max(1,Math.min(10,limit))]);await claim.query("select ordyn_private.enqueue_due_identity($1)",[Math.max(1,Math.min(10,limit))]);}
  const kinds=targetId?[targetKind]:["reconcile","expiry","email"];
  for(const kind of kinds){
   const remaining=Math.min(targetId?10:2,Math.max(1,Math.min(10,limit))-summary.claimed);if(remaining<=0)break;
   const jobs=z.array(jobSchema).parse((await claim.query("select * from ordyn_private.claim_jobs_filtered($1,$2,$3)",[remaining,kind,targetId??null])).rows);
   summary.claimed+=jobs.length;
   for(const job of jobs){
    const finish=async(result:string,error:string|null=null,provider:string|null=null,ref:string|null=null)=>{
     const out=(await worker.query("select ordyn_private.finish_job($1,$2,$3,$4,$5,$6) as result",[job.id,job.lease_token,result,error,provider,ref])).rows[0]?.result;
     if(out.state==="succeeded")summary.completed++;else if(out.state==="retry")summary.retried++;else if(out.state==="dead")summary.dead++;else if(out.state==="cancelled")summary.cancelled++;
    };
    try{
     if(job.kind==="reconcile"){await worker.query("select ordyn_private.reconcile_lifecycle_job($1,$2)",[job.id,job.lease_token]);await finish("success",null,"internal");continue;}
     if(job.kind==="expiry"){
      const leased=(await worker.query("select * from ordyn_private.leased_job($1,$2)",[job.id,job.lease_token])).rows[0];
      if(leased?.payload?.purpose==="attachment_cleanup"){
       const raw=(await worker.query("select ordyn_private.prepare_file_cleanup($1,$2) as result",[job.id,job.lease_token])).rows[0]?.result;
       if(!raw){await finish("cancelled","TARGET_UNAVAILABLE");continue;}
       const binding=z.object({attachmentId:z.uuid(),quarantineKey:z.string(),finalKey:z.string()}).parse(raw);
       await withObjectLock(binding.quarantineKey,async()=>{
        await worker.query("begin");
        try{
         const current=(await worker.query("select ordyn_private.prepare_file_cleanup($1,$2) as result",[job.id,job.lease_token])).rows[0]?.result;
         if(!current)throw Error("Cleanup unavailable");
         await removePrivateObject(binding.quarantineKey);await removePrivateObject(binding.finalKey);
         await worker.query("select ordyn_private.confirm_file_deleted($1,$2)",[job.id,job.lease_token]);await worker.query("select ordyn_private.finish_job($1,$2,'success',null,'internal',null)",[job.id,job.lease_token]);await worker.query("commit");summary.completed++;
        }catch(error){await worker.query("rollback");throw error;}
       },true);
      }else{await worker.query("select ordyn_private.expire_identity_target($1,$2)",[job.id,job.lease_token]);await finish("success",null,"internal");}
      continue;
     }
     const raw=(await worker.query("select ordyn_private.prepare_identity_email($1,$2) as mail",[job.id,job.lease_token])).rows[0]?.mail;
     if(!raw){await finish("cancelled","TARGET_UNAVAILABLE");continue;}
     const body=message(config,raw);if(!body){await finish("permanent_failure","TOKEN_KEY_MISMATCH");continue;}
     const messageId=job.id+"@ordyn.test";
     if(await delivered(config,messageId)){await finish("success",null,"mailpit",messageId);continue;}
     const budget=await auth.query("select ordyn_private.throttle($1,86400,100,'hit') as allowed",[createHmac("sha256",config.secret).update("mail").digest()]);
     if(!budget.rows[0]?.allowed){await finish("transient_failure","MAIL_CAPACITY");summary.deferred++;continue;}
     const fresh=(await worker.query("select ordyn_private.prepare_identity_email($1,$2) as mail",[job.id,job.lease_token])).rows[0]?.mail;
     if(!fresh||JSON.stringify(fresh)!==JSON.stringify(raw)){await finish("cancelled","TARGET_UNAVAILABLE");continue;}
     // Local loopback only, after the transaction that recorded the job.
     await createTransport({host:"127.0.0.1",port:config.smtp,ignoreTLS:true,connectionTimeout:5000,greetingTimeout:5000,socketTimeout:5000}).sendMail({from:"Ordyn <accounts@ordyn.test>",...body,messageId:"<"+messageId+">"});
     await finish("success",null,"mailpit",messageId);summary.sent++;
    }catch{
     try{await finish("unknown","DELIVERY_UNCONFIRMED");}catch{/* Expired/committed lease is reconciled by the next scheduler batch. */}
    }
   }
  }
  return summary;
 }finally{await Promise.allSettled([claim.end(),worker.end(),auth.end()]);}
}
