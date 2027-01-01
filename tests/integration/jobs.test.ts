import {randomUUID} from "node:crypto";
import {loadEnvFile} from "node:process";
import {Client} from "pg";
import {drizzle} from "drizzle-orm/node-postgres";
import {sql} from "drizzle-orm";
import {bindScope} from "../../src/server/db/scope";
import {readNotificationInbox,markNotification} from "../../src/server/db/notifications";
import {it,expect} from "vitest";
import {createTenantFixture} from "../fixtures/database";
loadEnvFile(".env.database.local");
async function connection(role:string){
 const url=new URL(process.env[`ORDYN_TEST_${role.toUpperCase()}_URL`]??"");
 if(url.host!=="127.0.0.1:55432"||url.pathname!=="/ordyn_test")throw Error("Dedicated test database required");
 const db=new Client({connectionString:url.href});await db.connect();if(role==="migration_owner")await db.query("set role migration_owner");return db;
}
async function job(db:Client,org:string,max=2){
 const id=randomUUID();await db.query("insert into jobs(id,scope,org_id,kind,dedupe_key,target_id,state,available_at,max_attempts,payload) values($1,'tenant',$2,'email',$3,$1,'ready',now()-interval '1 minute',$4,'{}')",[id,org,id,max]);return id;
}
async function fixture(db:Client){await db.query("begin");try{const f=await createTenantFixture(db,"queue");await db.query("commit");return f;}catch(e){await db.query("rollback");throw e;}}
it("claims each due job once, records its scoped attempt and restricts completion to the matching lease",async()=>{
 const admin=await connection("migration_owner"),claim=await connection("job_claim"),other=await connection("job_claim"),worker=await connection("job_runtime");
 try{
  const f=await fixture(admin);const ids=[await job(admin,f.orgId),await job(admin,f.orgId)];
  const batches=await Promise.all([claim.query("select * from ordyn_private.claim_jobs_filtered(10,'email',$1)",[ids[0]]),other.query("select * from ordyn_private.claim_jobs_filtered(10,'email',$1)",[ids[0]])]);
  const second=await claim.query("select * from ordyn_private.claim_jobs_filtered(10,'email',$1)",[ids[1]]);
  const own=[...batches.flatMap(b=>b.rows),...second.rows];expect(own).toHaveLength(2);expect(new Set(own.map(r=>r.id)).size).toBe(2);
  const item=own[0];expect((await worker.query("select * from ordyn_private.leased_job($1,$2)",[item.id,item.lease_token])).rows[0]).toMatchObject({org_id:f.orgId,kind:"email"});
  expect((await worker.query("select * from ordyn_private.leased_job($1,$2)",[item.id,randomUUID()])).rows).toEqual([]);
  await expect(worker.query("select ordyn_private.finish_job($1,$2,'success',null,'mailpit','reference')",[item.id,randomUUID()])).rejects.toMatchObject({code:"42501"});
  await expect(claim.query("select ordyn_private.finish_job($1,$2,'success',null,'mailpit','reference')",[item.id,item.lease_token])).rejects.toMatchObject({code:"42501"});
  const complete=()=>worker.query("select ordyn_private.finish_job($1,$2,'success',null,'mailpit','reference') as result",[item.id,item.lease_token]);
  expect((await complete()).rows[0].result).toEqual({attempt:1,result:"success",state:"succeeded"});expect((await complete()).rows[0].result.state).toBe("succeeded");
  const attempts=(await admin.query("select result,org_id from job_attempts where job_id=$1",[item.id])).rows;expect(attempts).toEqual([{result:"success",org_id:f.orgId}]);
  await worker.query("select ordyn_private.finish_job($1,$2,'cancelled','CANCELLED',null,null)",[own[1].id,own[1].lease_token]);
 }finally{await Promise.all([admin.end(),claim.end(),other.end(),worker.end()]);}
});
it("backs off retries, recovers expired leases, refuses stale completion and preserves dead attempts",async()=>{
 const admin=await connection("migration_owner"),claim=await connection("job_claim"),worker=await connection("job_runtime");
 try{
  const f=await fixture(admin),id=await job(admin,f.orgId,2);
  const first=(await claim.query("select * from ordyn_private.claim_jobs_filtered(10,'email',$1)",[id])).rows.find(r=>r.id===id);
  const result=(await worker.query("select ordyn_private.finish_job($1,$2,'transient_failure','SMTP_TIMEOUT','mailpit',null) as result",[id,first.lease_token])).rows[0].result;expect(result.state).toBe("retry");
  expect((await admin.query("select available_at>clock_timestamp() as deferred from jobs where id=$1",[id])).rows[0].deferred).toBe(true);
  await admin.query("update jobs set available_at=now()-interval '1 minute' where id=$1",[id]);
  const second=(await claim.query("select * from ordyn_private.claim_jobs_filtered(10,'email',$1)",[id])).rows.find(r=>r.id===id);expect(second.lease_token).not.toBe(first.lease_token);
  await admin.query("update jobs set lease_until=now()-interval '1 minute' where id=$1",[id]);
  await claim.query("select * from ordyn_private.claim_jobs_filtered(10,'email',$1)",[id]);
  await expect(worker.query("select ordyn_private.finish_job($1,$2,'success',null,'mailpit','late')",[id,second.lease_token])).rejects.toMatchObject({code:"42501"});
  expect((await admin.query("select state,attempt_count,last_error_code from jobs where id=$1",[id])).rows).toEqual([{state:"dead",attempt_count:2,last_error_code:"LEASE_EXPIRED"}]);
  expect((await admin.query("select result from job_attempts where job_id=$1 order by attempt_no",[id])).rows).toEqual([{result:"transient_failure"},{result:"unknown"}]);
 }finally{await Promise.all([admin.end(),claim.end(),worker.end()]);}
});

it("restricts notification reads, mutation and deep links to the current recipient and project",async()=>{
 const admin=await connection("migration_owner"),business=await connection("business_runtime"),client=await connection("client_runtime");
 try{
  const f=await fixture(admin),agencyId=randomUUID(),clientId=randomUUID();
  await admin.query("insert into notifications(org_id,id,recipient_user_id,project_id,audience,type,dedupe_key,target_kind,target_id) values($1,$2,$3,$4,'agency','review',$2::uuid::text,'project',$4),($1,$5,$6,$4,'client','decision',$5::uuid::text,'project',$4)",[f.orgId,agencyId,f.identities.manager.actorId,f.projectId,clientId,f.identities.reviewer.actorId]);
  const scoped=async<T>(who:keyof typeof f.identities,portal:"agency"|"client",work:(tx:Parameters<Parameters<ReturnType<typeof drizzle>["transaction"]>[0]>[0])=>Promise<T>)=>drizzle(portal==="agency"?business:client).transaction(async tx=>{const id=f.identities[who];await bindScope(tx,{orgId:f.orgId,actorId:id.actorId,sessionId:id.sessionId,portal});return work(tx);});
  const list=await scoped("manager","agency",tx=>readNotificationInbox(tx,f.orgId,"agency",f.identities.manager.actorId));expect(list.rows).toMatchObject([{id:agencyId,path:"/agency/projects/"+f.projectId+"?org="+f.orgId}]);expect(list.unreadCount).toBe(1);
  expect((await scoped("owner","agency",tx=>readNotificationInbox(tx,f.orgId,"agency",f.identities.owner.actorId))).rows).toEqual([]);
  await expect(scoped("owner","agency",tx=>markNotification(tx,{orgId:f.orgId,portal:"agency",id:agencyId,read:true}))).rejects.toMatchObject({cause:{code:"42501"}});
  expect(await scoped("manager","agency",tx=>markNotification(tx,{orgId:f.orgId,portal:"agency",id:agencyId,read:true}))).toBe(1);
  expect(await scoped("manager","agency",tx=>markNotification(tx,{orgId:f.orgId,portal:"agency",id:agencyId,read:true}))).toBe(0);
  expect((await scoped("reviewer","client",tx=>readNotificationInbox(tx,f.orgId,"client",f.identities.reviewer.actorId))).rows).toMatchObject([{id:clientId,path:"/client/projects/"+f.projectId+"?org="+f.orgId}]);
  expect(await scoped("reviewer","client",tx=>markNotification(tx,{orgId:f.orgId,portal:"client",id:clientId,read:true}))).toBe(1);
  await admin.query("update project_agency_access set revoked_at=now() where (org_id,project_id,membership_id)=($1,$2,$3)",[f.orgId,f.projectId,f.identities.manager.membershipId]);
  expect((await scoped("manager","agency",tx=>readNotificationInbox(tx,f.orgId,"agency",f.identities.manager.actorId))).rows).toEqual([]);
  expect((await scoped("manager","agency",tx=>tx.execute(sql`select ordyn_private.notification_path(${f.orgId}::uuid,${agencyId}::uuid) as path`))).rows[0].path).toBeNull();
 }finally{await Promise.all([admin.end(),business.end(),client.end()]);}
});

it("schedules overdue subscription transitions, reconciles the exact term and preserves existing records",async()=>{
 const admin=await connection("migration_owner"),claim=await connection("job_claim"),worker=await connection("job_runtime");
 try{
  const f=await fixture(admin),subscription=randomUUID(),term=randomUUID(),start=new Date(Date.now()-60*86400000),end=new Date(start.getTime()+14*86400000);
  await admin.query("begin");await admin.query("insert into subscriptions(org_id,id,status,trial_started_at,trial_ends_at,current_term_id) values($1,$2,'trialing',$3,$4,$5)",[f.orgId,subscription,start,end,term]);await admin.query("insert into subscription_terms(org_id,id,subscription_id,plan_version_id,mode,period_start,period_end,effective_at) select $1,$2,$3,id,'trial',$4,$5,$4 from plan_versions where plan_code='growth' order by revision desc limit 1",[f.orgId,term,subscription,start,end]);await admin.query("commit");
  await claim.query("select ordyn_private.enqueue_due_lifecycle(10)");
  const job=(await claim.query("select * from ordyn_private.claim_jobs_filtered(10,'reconcile',$1)",[term])).rows[0];expect(job.org_id).toBe(f.orgId);
  expect((await worker.query("select ordyn_private.reconcile_lifecycle_job($1,$2) as changed",[job.id,job.lease_token])).rows[0].changed).toBe(true);
  expect((await worker.query("select ordyn_private.reconcile_lifecycle_job($1,$2) as changed",[job.id,job.lease_token])).rows[0].changed).toBe(false);
  await worker.query("select ordyn_private.finish_job($1,$2,'success',null,'internal',null)",[job.id,job.lease_token]);
  expect((await admin.query("select status,restricted_at from subscriptions where (org_id,id)=($1,$2)",[f.orgId,subscription])).rows[0]).toMatchObject({status:"restricted",restricted_at:end});
  expect((await admin.query("select count(*)::int as count from projects where org_id=$1",[f.orgId])).rows[0].count).toBe(2);
 }finally{await Promise.all([admin.end(),claim.end(),worker.end()]);}
});
it("queues essential email independently of optional review reminders and rechecks preferences at delivery",async()=>{
 const admin=await connection("migration_owner"),claim=await connection("job_claim"),worker=await connection("job_runtime");
 try{
  const f=await fixture(admin),recipient=f.identities.manager.actorId;
  const insert=async(type:string)=>{const id=randomUUID();await admin.query("insert into notifications(org_id,id,recipient_user_id,project_id,audience,type,dedupe_key,target_kind,target_id) values($1,$2,$3,$4,'agency',$5,$2::uuid::text,'project',$2)",[f.orgId,id,recipient,f.projectId,type]);return id;};
  const off=await insert("reminder"),essential=await insert("review");
  expect((await admin.query("select notification_id from jobs where notification_id in ($1,$2)",[off,essential])).rows).toEqual([{notification_id:essential}]);
  await admin.query("insert into user_settings(user_id,theme,account_state,notification_preferences) values($1,'system','active','{\"optionalReviewReminderEmail\":true}')",[recipient]);
  const opted=await insert("reminder");
  const job=(await claim.query("select * from ordyn_private.claim_jobs_filtered(10,'email',$1)",[opted])).rows[0];expect(job).toBeTruthy();
  expect((await worker.query("select ordyn_private.prepare_identity_email($1,$2) as result",[job.id,job.lease_token])).rows[0].result).toMatchObject({purpose:"notification",type:"reminder"});
  await admin.query("update user_settings set notification_preferences='{\"optionalReviewReminderEmail\":false}' where user_id=$1",[recipient]);
  expect((await worker.query("select ordyn_private.prepare_identity_email($1,$2) as result",[job.id,job.lease_token])).rows[0].result).toBeNull();
  await worker.query("select ordyn_private.finish_job($1,$2,'cancelled','TARGET_UNAVAILABLE',null,null)",[job.id,job.lease_token]);
  const essentialJob=(await claim.query("select * from ordyn_private.claim_jobs_filtered(10,'email',$1)",[essential])).rows[0];expect((await worker.query("select ordyn_private.prepare_identity_email($1,$2) as result",[essentialJob.id,essentialJob.lease_token])).rows[0].result).toMatchObject({type:"review"});
  await worker.query("select ordyn_private.finish_job($1,$2,'cancelled','TEST_COMPLETE',null,null)",[essentialJob.id,essentialJob.lease_token]);
 }finally{await Promise.all([admin.end(),claim.end(),worker.end()]);}
});
