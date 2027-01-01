import { randomUUID,createHash } from "node:crypto";
import { loadEnvFile } from "node:process";
import { Client } from "pg";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { expect, it } from "vitest";
import { createTenantFixture } from "../fixtures/database";
import { bindScope } from "../../src/server/db/scope";
import { createDirectoryRecord,readDirectory,readDirectoryDetail,updateDirectoryRecord,manageParticipant,readParticipants,commandClientAccess } from "../../src/server/db/directory";
import type { DirectoryCreate } from "../../src/server/db/directory-contract";

loadEnvFile(".env.database.local");
type Fixture = Awaited<ReturnType<typeof createTenantFixture>>;
function connection(role: string) {
  const url = new URL(process.env[`ORDYN_TEST_${role.toUpperCase()}_URL`] ?? "");
  if (url.host !== "127.0.0.1:55432" || url.pathname !== "/ordyn_test") throw Error("Dedicated test database required");
  return url.href;
}
async function admin<T>(work: (db: Client) => Promise<T>) {
  const db = new Client({ connectionString: connection("migration_owner") });
  await db.connect();
  try {
    await db.query("BEGIN");
    await db.query("SET ROLE migration_owner");
    const result = await work(db);
    await db.query("COMMIT");
    return result;
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  } finally { await db.end(); }
}
async function fixture(db: Client, expired = false) {
  const f = await createTenantFixture(db, "organization");
  const id = randomUUID(), term = randomUUID();
  const start = new Date(Date.now() - (expired ? 15 : 1) * 86400000);
  const end = new Date(start.getTime() + 14 * 86400000);
  await db.query("INSERT INTO subscriptions(org_id,id,status,trial_started_at,trial_ends_at,current_term_id) VALUES($1,$2,'trialing',$3,$4,$5)", [f.orgId,id,start,end,term]);
  await db.query(`INSERT INTO subscription_terms(org_id,id,subscription_id,plan_version_id,mode,period_start,period_end,effective_at)
    SELECT $1,$2,$3,id,'trial',$4,$5,$4 FROM plan_versions WHERE plan_code='growth' ORDER BY revision DESC LIMIT 1`,[f.orgId,term,id,start,end]);
  return f;
}
async function scoped<T>(f: Fixture, who: keyof Fixture["identities"], run: (tx: Parameters<Parameters<ReturnType<typeof drizzle>["transaction"]>[0]>[0]) => Promise<T>, orgId = f.orgId) {
  const db = new Client({ connectionString: connection("business_runtime") });
  await db.connect();
  try {
    return await drizzle(db).transaction(async tx => {
      const identity = f.identities[who];
      await bindScope(tx,{ orgId, actorId: identity.actorId, sessionId: identity.sessionId, portal:"agency" });
      return run(tx);
    });
  } finally { await db.end(); }
}




function project(f:Fixture,input:Extract<DirectoryCreate,{op:"projects.create"}>["input"]):Extract<DirectoryCreate,{op:"projects.create"}> {
 return {orgId:f.orgId,intent:randomUUID(),op:"projects.create",input};
}
it("creates a nested client and project exactly once with assigned manager and quota",async()=>{
 const f=await admin(db=>fixture(db));
 const input=project(f,{title:"New assignment",currency:"USD",newClient:{name:"New client"}});
 const run=()=>scoped(f,"manager",tx=>createDirectoryRecord(tx,input));
 const [id,again]=await Promise.all([run(),run()]);expect(id).toEqual(again);
 const visible=await scoped(f,"manager",tx=>readDirectory(tx,f.orgId,"projects",{search:"New assignment"}));
 expect(visible.rows).toMatchObject([{id,name:"New assignment",client:"New client",status:"draft"}]);
 expect((await scoped(f,"contributor",tx=>readDirectory(tx,f.orgId,"projects",{search:"New assignment"}))).rows).toEqual([]);
 await expect(scoped(f,"manager",tx=>createDirectoryRecord(tx,{...input,input:{title:"Different title",currency:"USD",newClient:{name:"New client"}}}))).rejects.toMatchObject({cause:{message:"IDEMPOTENCY_CONFLICT"}});
 await admin(async db=>{
  expect((await db.query("select committed,reserved from usage_counters where org_id=$1 and metric='active_projects'",[f.orgId])).rows).toEqual([{committed:"3",reserved:"0"}]);
  expect((await db.query("select count(*)::int as count from clients where org_id=$1 and name='New client'",[f.orgId])).rows[0].count).toBe(1);
 });
});
it("validates authority, tenant scope, client ownership and currency",async()=>{
 const [f,other]=await admin(async db=>[await fixture(db),await fixture(db)]);
 const client={op:"clients.create",orgId:f.orgId,intent:randomUUID(),input:{name:"Owner-only client"}} as const;
 await expect(scoped(f,"manager",tx=>createDirectoryRecord(tx,client))).rejects.toMatchObject({cause:{message:"FORBIDDEN"}});
 const id=await scoped(f,"owner",tx=>createDirectoryRecord(tx,client));
 await expect(scoped(f,"manager",tx=>createDirectoryRecord(tx,project(f,{title:"Not owned",currency:"USD",clientId:id})))).rejects.toMatchObject({cause:{message:"FORBIDDEN"}});
 await expect(scoped(f,"owner",tx=>createDirectoryRecord(tx,project(f,{title:"Foreign",currency:"USD",clientId:other.clientId})))).rejects.toMatchObject({cause:{message:"FORBIDDEN"}});
 await expect(scoped(f,"contributor",tx=>createDirectoryRecord(tx,project(f,{title:"Forbidden",currency:"USD",clientId:f.clientId})))).rejects.toMatchObject({cause:{message:"FORBIDDEN"}});
 await expect(scoped(f,"owner",tx=>createDirectoryRecord(tx,project(f,{title:"Unsupported",currency:"ZZZ",clientId:f.clientId})))).rejects.toMatchObject({cause:{message:"INVALID_INPUT"}});
 expect((await scoped(f,"owner",tx=>readDirectory(tx,f.orgId,"clients",{search:"Owner-only"}))).rows).toMatchObject([{id}]);
 expect((await scoped(f,"manager",tx=>readDirectory(tx,f.orgId,"clients",{search:"Owner-only"}))).rows).toEqual([]);
 await expect(scoped(f,"owner",tx=>readDirectory(tx,other.orgId,"clients"))).rejects.toThrow();
});
it("rejects restricted creation and rolls back nested client when at project capacity",async()=>{
 const f=await admin(async db=>{
  const f=await fixture(db);
  await db.query("insert into projects(org_id,id,client_id,title,manager_membership_id,currency_code,currency_exponent,status,created_by) select $1,gen_random_uuid(),$2,'Capacity '||i,$3,'USD',2,'draft',$4 from generate_series(1,48) i",[f.orgId,f.clientId,f.identities.owner.membershipId,f.identities.owner.actorId]);
  return f;
 });
 await expect(scoped(f,"owner",tx=>createDirectoryRecord(tx,project(f,{title:"Over limit",currency:"USD",newClient:{name:"Rollback client"}})))).rejects.toMatchObject({cause:{message:"QUOTA_EXCEEDED"}});
 expect((await scoped(f,"owner",tx=>readDirectory(tx,f.orgId,"clients",{search:"Rollback client"}))).rows).toEqual([]);
 const expired=await admin(db=>fixture(db,true));
 await expect(scoped(expired,"owner",tx=>createDirectoryRecord(tx,project(expired,{title:"Expired",currency:"USD",clientId:expired.clientId})))).rejects.toMatchObject({cause:{message:"SUBSCRIPTION_RESTRICTED"}});
});

it("updates metadata under guarded retries, preserves assignments, and rejects unresolved archive",async()=>{
 const f=await admin(db=>fixture(db));
 const p=await scoped(f,"owner",tx=>readDirectoryDetail(tx,f.orgId,"projects",f.projectId));
 const update={op:"projects.updateMetadata",orgId:f.orgId,id:p.id,intent:randomUUID(),guard:p.guard,input:{title:"Updated project",plannedStart:"2027-01-01",plannedEnd:"2027-02-01"}} as const;
 const retry=()=>scoped(f,"manager",tx=>updateDirectoryRecord(tx,update));
 expect(await Promise.all([retry(),retry()])).toEqual([p.id,p.id]);
 expect(await scoped(f,"manager",tx=>readDirectoryDetail(tx,f.orgId,"projects",p.id))).toMatchObject({name:"Updated project",plannedStart:"2027-01-01"});
 await expect(scoped(f,"manager",tx=>updateDirectoryRecord(tx,{...update,intent:randomUUID()}))).rejects.toMatchObject({cause:{message:"STALE_STATE"}});
 const client=await scoped(f,"owner",tx=>readDirectoryDetail(tx,f.orgId,"clients",f.clientId));
 await expect(scoped(f,"owner",tx=>updateDirectoryRecord(tx,{op:"clients.archive",orgId:f.orgId,id:client.id,guard:client.guard,intent:randomUUID(),input:{reason:"Archive request"}}))).rejects.toMatchObject({cause:{message:"UNRESOLVED_WORK"}});
 const standalone=await scoped(f,"owner",tx=>createDirectoryRecord(tx,{op:"clients.create",orgId:f.orgId,intent:randomUUID(),input:{name:"Standalone client"}}));
 const d=await scoped(f,"owner",tx=>readDirectoryDetail(tx,f.orgId,"clients",standalone));
 await scoped(f,"owner",tx=>updateDirectoryRecord(tx,{op:"clients.archive",orgId:f.orgId,id:d.id,guard:d.guard,intent:randomUUID(),input:{reason:"Archive record"}}));
 const archived=await scoped(f,"owner",tx=>readDirectoryDetail(tx,f.orgId,"clients",d.id));expect(archived.status).toBe("archived");
 await scoped(f,"owner",tx=>updateDirectoryRecord(tx,{op:"clients.restore",orgId:f.orgId,id:d.id,guard:archived.guard,intent:randomUUID(),input:{reason:"Restore record"}}));
 expect((await scoped(f,"owner",tx=>readDirectoryDetail(tx,f.orgId,"clients",d.id))).status).toBe("active");
 await expect(scoped(f,"contributor",tx=>updateDirectoryRecord(tx,{...update,intent:randomUUID()}))).rejects.toMatchObject({cause:{message:"FORBIDDEN"}});
});

it("grants both designations, protects pending authority, and leaves an expired delegation vacant",async()=>{
 const f=await admin(db=>fixture(db));
 const intent=randomUUID();
 const run=(expected:string|null,expiry:Date|null,key:string,who:keyof Fixture["identities"]="owner")=>scoped(f,who,tx=>tx.execute(sql`select ordyn_private.authority_command(${f.orgId}::uuid,${f.projectId}::uuid,'scope_commercial',${f.accessId}::uuid,${expected}::uuid,'Temporary delegation',${expiry?.toISOString()??null}::timestamptz,${key}::uuid) as id`));
 const expiry=new Date(Date.now()+2500);
 const [a,b]=await Promise.all([run(f.grantId,expiry,intent),run(f.grantId,expiry,intent)]);
 const id=String(a.rows[0].id); expect(b.rows[0].id).toBe(id);
 await expect(run(f.grantId,null,randomUUID())).rejects.toMatchObject({cause:{message:"STALE_STATE"}});
 await expect(run(id,null,randomUUID(),"contributor")).rejects.toMatchObject({cause:{message:"FORBIDDEN"}});
 await new Promise(resolve=>setTimeout(resolve,Math.max(0,expiry.getTime()-Date.now()+100)));
 await admin(async db=>{
  expect((await db.query("select count(*)::int as count from approver_grants where org_id=$1 and project_id=$2 and designation='scope_commercial' and revoked_at is null and (expires_at is null or expires_at>clock_timestamp())",[f.orgId,f.projectId])).rows[0].count).toBe(0);
  expect((await db.query("select count(*)::int as count from approver_grants where org_id=$1 and project_id=$2 and designation='deliverable' and revoked_at is null",[f.orgId,f.projectId])).rows[0].count).toBe(1);
 });
 const claim=new Client({connectionString:connection("job_claim")}),worker=new Client({connectionString:connection("job_runtime")});await Promise.all([claim.connect(),worker.connect()]);
 try {const job=(await claim.query("select * from ordyn_private.claim_jobs_filtered(10,'expiry',$1)",[id])).rows[0];expect(job).toBeTruthy();await worker.query("select ordyn_private.expire_identity_target($1,$2)",[job.id,job.lease_token]);await worker.query("select ordyn_private.expire_identity_target($1,$2)",[job.id,job.lease_token]);await worker.query("select ordyn_private.finish_job($1,$2,'success',null,'internal',null)",[job.id,job.lease_token]);}finally{await Promise.all([claim.end(),worker.end()]);}
 await admin(async db=>{const notifications=(await db.query("select recipient_user_id,type from notifications where org_id=$1 and target_id=$2 and target_kind='authority_expiry'",[f.orgId,id])).rows;expect(notifications).toEqual([{recipient_user_id:f.identities.owner.actorId,type:"security"}]);expect((await db.query("select count(*)::int as count from audit_events where org_id=$1 and target_id=$2 and action='authority.expired'",[f.orgId,id])).rows[0].count).toBe(1);expect((await db.query("select count(*)::int as count from jobs j join notifications n on (j.org_id,j.notification_id)=(n.org_id,n.id) where n.target_id=$1 and j.kind='email'",[id])).rows[0].count).toBe(1);});
 const next=await run(null,null,randomUUID()); expect(next.rows[0].id).not.toBe(id);
 await admin(async db=>expect((await db.query("select revoked_at,replaced_grant_id from approver_grants where org_id=$1 and project_id=$2 and id=$3",[f.orgId,f.projectId,next.rows[0].id])).rows[0]).toMatchObject({revoked_at:null,replaced_grant_id:null}));
});

it("assigns and revokes agency access, prevents accountable removal, and manages client contacts",async()=>{
 const f=await admin(db=>fixture(db));
 const command={op:"assignment",orgId:f.orgId,projectId:f.projectId,membershipId:f.identities.contributor.membershipId,assign:false,reason:"Assignment ended",intent:randomUUID()} as const;
 const execute=()=>scoped(f,"manager",tx=>manageParticipant(tx,command));
 expect(await Promise.all([execute(),execute()])).toEqual([command.membershipId,command.membershipId]);
 expect((await scoped(f,"contributor",tx=>readDirectory(tx,f.orgId,"projects"))).rows).toEqual([]);
 await expect(scoped(f,"owner",tx=>manageParticipant(tx,{...command,membershipId:f.identities.manager.membershipId,intent:randomUUID()}))).rejects.toMatchObject({cause:{message:"FORBIDDEN"}});
 await scoped(f,"manager",tx=>manageParticipant(tx,{...command,assign:true,intent:randomUUID()}));
 expect((await scoped(f,"contributor",tx=>readDirectory(tx,f.orgId,"projects"))).rows).toHaveLength(1);
 const add={op:"contact.add",orgId:f.orgId,clientId:f.clientId,name:"New contact",email:randomUUID()+"@example.invalid",intent:randomUUID()} as const;
 const id=await scoped(f,"manager",tx=>manageParticipant(tx,add));
 const directory=await scoped(f,"owner",async tx=>readParticipants(tx,f.orgId,await readDirectoryDetail(tx,f.orgId,"clients",f.clientId)));
 const contact=directory.contacts.find(c=>c.id===id)!;expect(contact.status).toBe("invited");
 await scoped(f,"owner",tx=>manageParticipant(tx,{op:"contact.update",orgId:f.orgId,clientId:f.clientId,contactId:id,guard:contact.guard,name:"Updated contact",email:contact.email,intent:randomUUID()}));
 await scoped(f,"owner",tx=>manageParticipant(tx,{op:"contact.revoke",orgId:f.orgId,clientId:f.clientId,contactId:id,reason:"Departed",intent:randomUUID()}));
 expect((await scoped(f,"owner",async tx=>readParticipants(tx,f.orgId,await readDirectoryDetail(tx,f.orgId,"clients",f.clientId)))).contacts.find(c=>c.id===id)).toMatchObject({status:"revoked",name:"Updated contact"});
});
it("issues identity-bound invitations, rejects obsolete links, revokes client authority and keeps agency seat usage unchanged",async()=>{
 const f=await admin(db=>fixture(db));
 const actor=randomUUID(),session=randomUUID(),email=actor+"@example.invalid";
 await admin(async db=>{await db.query("insert into auth_users(id,name,email,email_verified) values($1,'External contact',$2,true)",[actor,email]);await db.query("insert into auth_sessions(id,user_id,token,expires_at) values($1,$2,$3,now()+interval '1 day')",[session,actor,randomUUID()]);await db.query("insert into session_assurance(session_id,user_id,authenticated_at) values($1,$2,now())",[session,actor]);});
 const id=await scoped(f,"owner",tx=>manageParticipant(tx,{op:"contact.add",orgId:f.orgId,clientId:f.clientId,name:"External contact",email,intent:randomUUID()}));
 const digest=()=>createHash("sha256").update(randomUUID()).digest();const first=digest(),second=digest();
 const create={op:"invite",orgId:f.orgId,projectId:f.projectId,targetId:id,role:"approver",intent:randomUUID()} as const;
 const invite=await scoped(f,"owner",tx=>commandClientAccess(tx,create,first));expect(invite).toMatchObject({deliver:true,email});
 const reply=await scoped(f,"owner",tx=>commandClientAccess(tx,create,first));expect(reply).toMatchObject({id:invite.id,deliver:false});
 const replacement=await scoped(f,"owner",tx=>commandClientAccess(tx,{op:"resend",orgId:f.orgId,projectId:f.projectId,targetId:invite.id,intent:randomUUID()},second));expect(replacement.deliver).toBe(true);
 const auth=new Client({connectionString:connection("auth_runtime")});await auth.connect();
 try{
  await expect(auth.query("select * from ordyn_private.redeem($1,$2,$3)",[actor,session,first])).rejects.toThrow();
  await expect(auth.query("select * from ordyn_private.redeem($1,$2,$3)",[f.identities.reviewer.actorId,f.identities.reviewer.sessionId,second])).rejects.toThrow();
  expect((await auth.query("select * from ordyn_private.redeem($1,$2,$3)",[actor,session,second])).rows).toEqual([{org:f.orgId,portal:"client"}]);
 }finally{await auth.end();}
 const info=await scoped(f,"owner",async tx=>readParticipants(tx,f.orgId,await readDirectoryDetail(tx,f.orgId,"projects",f.projectId)));const a=info.access.find(a=>a.name==="External contact")!;expect(a.accepted).toBe(true);
 await scoped(f,"owner",tx=>manageParticipant(tx,{op:"authority",orgId:f.orgId,projectId:f.projectId,designation:"scope_commercial",accessId:a.id,expectedGrantId:f.grantId,reason:"New approver",intent:randomUUID()}));
 await scoped(f,"owner",tx=>commandClientAccess(tx,{op:"role",orgId:f.orgId,projectId:f.projectId,targetId:a.id,guard:a.guard,role:"reviewer",reason:"Reviewer only",intent:randomUUID()},null));
 const changed=await scoped(f,"owner",async tx=>readParticipants(tx,f.orgId,await readDirectoryDetail(tx,f.orgId,"projects",f.projectId)));expect(changed.grants.filter(g=>g.designation==="scope_commercial"&&g.current)).toEqual([]);
 await expect(scoped(f,"owner",tx=>commandClientAccess(tx,{op:"role",orgId:f.orgId,projectId:f.projectId,targetId:a.id,guard:a.guard,role:"approver",reason:"Stale",intent:randomUUID()},null))).rejects.toMatchObject({cause:{message:"STALE_STATE"}});
 await scoped(f,"owner",tx=>commandClientAccess(tx,{op:"revoke_access",orgId:f.orgId,projectId:f.projectId,targetId:a.id,reason:"Access ended",intent:randomUUID()},null));
 await admin(async db=>{expect((await db.query("select count(*)::int as count from memberships where org_id=$1 and status='enabled'",[f.orgId])).rows[0].count).toBe(3);expect((await db.query("select revoked_at is not null as revoked from project_client_access where (org_id,project_id,id)=($1,$2,$3)",[f.orgId,f.projectId,a.id])).rows[0].revoked).toBe(true);});
});

it("serializes competing final project slots and keeps signed directory cursors scoped",async()=>{
 const f=await admin(async db=>{const f=await fixture(db);await db.query("insert into projects(org_id,id,client_id,title,manager_membership_id,currency_code,currency_exponent,status,created_by) select $1,gen_random_uuid(),$2,'Capacity '||i,$3,'USD',2,'draft',$4 from generate_series(1,47) i",[f.orgId,f.clientId,f.identities.owner.membershipId,f.identities.owner.actorId]);return f;});
 const results=await Promise.allSettled(["First","Second"].map(name=>scoped(f,"owner",tx=>createDirectoryRecord(tx,project(f,{title:name,currency:"USD",newClient:{name}})))));expect(results.filter(r=>r.status==="fulfilled")).toHaveLength(1);expect(results.filter(r=>r.status==="rejected")).toHaveLength(1);
 await admin(async db=>{for(let n=0;n<53;n++)await db.query("insert into clients(org_id,id,name,status,created_by) values($1,gen_random_uuid(),$2,'active',$3)",[f.orgId,"History "+String(n).padStart(2,"0"),f.identities.owner.actorId]);});
 const page=await scoped(f,"owner",tx=>readDirectory(tx,f.orgId,"clients",{search:"History"}));expect(page.rows).toHaveLength(50);expect(page.next).toBeTruthy();
 const follow=await scoped(f,"owner",tx=>readDirectory(tx,f.orgId,"clients",{search:"History",after:page.next}));expect(follow.rows).toHaveLength(3);
 await expect(scoped(f,"owner",tx=>readDirectory(tx,f.orgId,"clients",{search:"Different",after:page.next}))).rejects.toThrow("INVALID_CURSOR");
});
it("projects client-visible current designations only within accepted assigned projects",async()=>{
 const f=await admin(db=>fixture(db));const db=new Client({connectionString:connection("client_runtime")});await db.connect();
 try{
 const user=f.identities.reviewer;
 const rows=await drizzle(db).transaction(async tx=>{await bindScope(tx,{orgId:f.orgId,actorId:user.actorId,sessionId:user.sessionId,portal:"client",projectId:f.projectId});return (await tx.execute(sql`select designation,project_id from client_authority where org_id=${f.orgId}::uuid order by designation`)).rows;});
 expect(rows).toEqual([{designation:"deliverable",project_id:f.projectId},{designation:"scope_commercial",project_id:f.projectId}]);
 await expect(drizzle(db).transaction(async tx=>{await bindScope(tx,{orgId:f.orgId,actorId:user.actorId,sessionId:user.sessionId,portal:"client",projectId:f.unassignedProjectId});})).rejects.toThrow("Scope unavailable");
 }finally{await db.end();}
});

it("rejects a commercial decision at expired authority, while allowing restricted security revocation",async()=>{
 const f=await admin(db=>fixture(db));
 const expiry=new Date(Date.now()+1500);
 const key=await scoped(f,"owner",tx=>manageParticipant(tx,{op:"authority",orgId:f.orgId,projectId:f.projectId,designation:"scope_commercial",accessId:f.accessId,expectedGrantId:f.grantId,reason:"Temporary",expiresAt:expiry.toISOString(),intent:randomUUID()}));
 const scopeId=randomUUID(),reviewId=randomUUID(),deliverable=randomUUID(),obligation=randomUUID();const hash=createHash("sha256").update("test terms").digest();
 await admin(async db=>{
  const v=[f.orgId,f.projectId],owner=f.identities.owner.actorId;
  await db.query("insert into scope_versions(org_id,project_id,id,version_no,status,summary,inclusions,exclusions,dependencies,total_net,currency_code,currency_exponent,canonical_version,created_by) values($1,$2,$3,1,'draft','Fixture scope','','','',10000,'USD',2,1,$4)",[...v,scopeId,owner]);
  await db.query("insert into deliverables(org_id,project_id,id,stable_number,created_by) values($1,$2,$3,1,$4)",[...v,deliverable,owner]);
  await db.query("insert into review_obligations(org_id,project_id,id,deliverable_id,obligation_no,state) values($1,$2,$3,$4,1,'planned')",[...v,obligation,deliverable]);
  await db.query("insert into scope_deliverables(org_id,project_id,scope_version_id,deliverable_id,obligation_id,sort_order,name,description,acceptance_criteria,inclusions,exclusions,dependencies,required,included,revision_limit,revision_unlimited) values($1,$2,$3,$4,$5,0,'Example','','','','','',true,true,1,false)",[...v,scopeId,deliverable,obligation]);
  await db.query("update scope_versions set status='pending',terms_hash=$4,published_at=now() where (org_id,project_id,id)=($1,$2,$3)",[...v,scopeId,hash]);
  await db.query("insert into review_requests(org_id,project_id,id,kind,scope_version_id,state,published_at,created_by) select org_id,project_id,$4,'scope',id,'pending',published_at,$5 from scope_versions where (org_id,project_id,id)=($1,$2,$3)",[...v,scopeId,reviewId,owner]);
 });
 await new Promise(resolve=>setTimeout(resolve,Math.max(0,expiry.getTime()-Date.now()+100)));
 await expect(admin(db=>db.query("insert into decisions(org_id,project_id,id,review_id,authority_grant_id,actor_user_id,actor_name,actor_email,designation,authority_snapshot,target_hash,outcome,acceptance_statement,acknowledged,decided_at) values($1,$2,$3,$4,$5,$6,'Synthetic approver','synthetic@example.invalid','scope_commercial','{}',$7,'approve','Accept fixture',true,now())",[f.orgId,f.projectId,randomUUID(),reviewId,key,f.identities.approver.actorId,hash]))).rejects.toThrow("Decision lacks current authority");
 const newGrant=await scoped(f,"owner",tx=>manageParticipant(tx,{op:"authority",orgId:f.orgId,projectId:f.projectId,designation:"scope_commercial",accessId:f.accessId,expectedGrantId:null,reason:"New authority",intent:randomUUID()}));
 await admin(async db=>{
  const v=[f.orgId,f.projectId],decision=randomUUID();
  await db.query("insert into decisions(org_id,project_id,id,review_id,authority_grant_id,actor_user_id,actor_name,actor_email,designation,authority_snapshot,target_hash,outcome,acceptance_statement,acknowledged,decided_at) values($1,$2,$3,$4,$5,$6,'Synthetic approver','synthetic@example.invalid','scope_commercial','{}',$7,'approve','Accept fixture',true,now())",[...v,decision,reviewId,newGrant,f.identities.approver.actorId,hash]);
  await db.query("update review_requests set state='decided',closed_at=now() where (org_id,project_id,id)=($1,$2,$3)",[...v,reviewId]);
  await db.query("update scope_versions set status='approved',effective_no=1,decision_id=$4 where (org_id,project_id,id)=($1,$2,$3)",[...v,scopeId,decision]);
  await db.query("insert into commitments(org_id,project_id,id,decision_id,scope_version_id,kind,signed_net,currency_code,effective_at) values($1,$2,$3,$4,$5,'baseline',10000,'USD',now())",[...v,randomUUID(),decision,scopeId]);
  await db.query("update projects set effective_scope_id=$3,currency_locked_at=now(),status='active' where (org_id,id)=($1,$2)",[...v,scopeId]);
  await db.query("update review_obligations set operative=true where (org_id,project_id,id)=($1,$2,$3)",[...v,obligation]);
 });
 const active=await scoped(f,"owner",tx=>readDirectoryDetail(tx,f.orgId,"projects",f.projectId));expect(active.currencyLocked).toBe(true);
 await expect(scoped(f,"owner",tx=>updateDirectoryRecord(tx,{op:"projects.updateMetadata",orgId:f.orgId,id:active.id,guard:active.guard,intent:randomUUID(),input:{currency:"INR"}}))).rejects.toMatchObject({cause:{message:"CURRENCY_FROZEN"}});
 await scoped(f,"manager",tx=>updateDirectoryRecord(tx,{op:"projects.pause",orgId:f.orgId,id:active.id,guard:active.guard,intent:randomUUID(),input:{reason:"Project paused"}}));
 const paused=await scoped(f,"manager",tx=>readDirectoryDetail(tx,f.orgId,"projects",f.projectId));expect(paused.status).toBe("on_hold");
 await scoped(f,"manager",tx=>updateDirectoryRecord(tx,{op:"projects.resume",orgId:f.orgId,id:paused.id,guard:paused.guard,intent:randomUUID(),input:{reason:"Resume project"}}));
 expect(await scoped(f,"manager",tx=>readDirectoryDetail(tx,f.orgId,"projects",f.projectId))).toMatchObject({status:"active",currency:"USD",currencyLocked:true});
 const restricted=await admin(db=>fixture(db,true));
 expect(await scoped(restricted,"owner",tx=>manageParticipant(tx,{op:"authority",orgId:restricted.orgId,projectId:restricted.projectId,designation:"scope_commercial",accessId:null,expectedGrantId:restricted.grantId,reason:"Withdraw authority",intent:randomUUID()}))).toBe(restricted.grantId);
});

it("enforces the directory role matrix and revokes active contact authority across its assignments",async()=>{
 const f=await admin(db=>fixture(db));
 const setRole=async(role:"admin"|"finance")=>admin(async db=>{
  const who=f.identities.contributor;await db.query("update memberships set role=$3 where (org_id,id)=($1,$2)",[f.orgId,who.membershipId,role]);
  await db.query("update auth_users set two_factor_enabled=$2 where id=$1",[who.actorId,role==="admin"]);
  who.sessionId=randomUUID();await db.query("insert into auth_sessions(id,user_id,token,expires_at) values($1,$2,$3,now()+interval '1 day')",[who.sessionId,who.actorId,randomUUID()]);await db.query("insert into session_assurance(session_id,user_id,authenticated_at,mfa_verified_at) values($1,$2,now(),case when $3 then now() end)",[who.sessionId,who.actorId,role==="admin"]);
 });
 await setRole("admin");
 const client=await scoped(f,"contributor",tx=>createDirectoryRecord(tx,{op:"clients.create",orgId:f.orgId,intent:randomUUID(),input:{name:"Admin client"}}));
 expect(await scoped(f,"contributor",tx=>readDirectoryDetail(tx,f.orgId,"clients",client))).toMatchObject({canEdit:true});
 await setRole("finance");
 expect((await scoped(f,"contributor",tx=>readDirectory(tx,f.orgId,"projects"))).rows).toHaveLength(2);
 expect(await scoped(f,"contributor",tx=>readDirectoryDetail(tx,f.orgId,"clients",client))).toMatchObject({canEdit:false,businessEmail:null,address:null});
 await expect(scoped(f,"contributor",tx=>createDirectoryRecord(tx,project(f,{title:"Finance forbidden",currency:"USD",clientId:client})))).rejects.toMatchObject({cause:{message:"FORBIDDEN"}});
 await expect(scoped(f,"manager",tx=>manageParticipant(tx,{op:"assignment",orgId:f.orgId,projectId:f.unassignedProjectId,membershipId:f.identities.contributor.membershipId,assign:true,intent:randomUUID()}))).rejects.toMatchObject({cause:{message:"FORBIDDEN"}});
 await scoped(f,"owner",tx=>manageParticipant(tx,{op:"contact.revoke",orgId:f.orgId,clientId:f.clientId,contactId:f.contactId,reason:"Representative departed",intent:randomUUID()}));
 const after=await scoped(f,"owner",async tx=>readParticipants(tx,f.orgId,await readDirectoryDetail(tx,f.orgId,"projects",f.projectId)));
 expect(after.grants.filter(g=>g.current)).toEqual([]);expect(after.access.find(a=>a.id===f.accessId)?.revoked).toBe(true);
 const db=new Client({connectionString:connection("client_runtime")});await db.connect();try{await expect(drizzle(db).transaction(async tx=>bindScope(tx,{orgId:f.orgId,actorId:f.identities.approver.actorId,sessionId:f.identities.approver.sessionId,projectId:f.projectId,portal:"client"}))).rejects.toThrow("Scope unavailable");}finally{await db.end();}
});
