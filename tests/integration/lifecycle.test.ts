import { randomUUID } from "node:crypto";
import { loadEnvFile } from "node:process";
import { Client } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { sql } from "drizzle-orm";
import { expect, it } from "vitest";
import { createTenantFixture } from "../fixtures/database";
import { bindScope } from "../../src/server/db/scope";
import { readAgencyEntitlements } from "../../src/server/db/entitlements";

loadEnvFile(".env.database.local");
type Fixture = Awaited<ReturnType<typeof createTenantFixture>>;
const day = 86400000;
const date = (days: number) => new Date(Date.now() + days * day);

function connection(role: string) {
  const url = new URL(process.env[`ORDYN_TEST_${role.toUpperCase()}_URL`] ?? "");
  if (url.host !== "127.0.0.1:55432" || url.pathname !== "/ordyn_test")
    throw Error("Dedicated local test database required");
  return url.href;
}
async function fixtureWork<T>(run: (db: Client) => Promise<T>) {
  const db = new Client({ connectionString: connection("migration_owner") });
  await db.connect();
  try {
    await db.query("BEGIN");
    await db.query("SET ROLE migration_owner");
    const result = await run(db);
    await db.query("COMMIT");
    return result;
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  } finally {
    await db.end();
  }
}
async function scoped<T>(f: Fixture, who: keyof Fixture["identities"], portal: "agency"|"client", run: (tx: Parameters<Parameters<ReturnType<typeof drizzle>["transaction"]>[0]>[0]) => Promise<T>) {
  const db = new Client({connectionString: connection(portal === "agency" ? "business_runtime" : "client_runtime")});
  await db.connect();
  try {
    return await drizzle(db).transaction(async tx => {
      const actor = f.identities[who];
      await bindScope(tx,{orgId:f.orgId,actorId:actor.actorId,sessionId:actor.sessionId,portal,...(portal==="client"?{projectId:f.projectId}:{})});
      return run(tx);
    });
  } finally { await db.end(); }
}
type SubscriptionFixture = {
  status: "trialing"|"active"|"past_due"|"restricted"|"cancelled"|"terminated";
  mode: "trial"|"paid";
  start: Date;
  end: Date;
  pastDue?: Date;
  restricted?: Date;
  cancelled?: Date;
  terminated?: Date;
  cancelAtEnd?: boolean;
};
async function subscription(db: Client, options: SubscriptionFixture) {
  const f = await createTenantFixture(db,"lifecycle");
  const id = randomUUID(), termId = randomUUID();
  await db.query(`INSERT INTO subscriptions(org_id,id,status,trial_started_at,trial_ends_at,past_due_since,restricted_at,
    cancelled_at,termination_at,current_term_id,cancel_at_period_end)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,[
    f.orgId,id,options.status,options.mode==="trial"?options.start:null,options.mode==="trial"?options.end:null,
    options.pastDue??null,options.restricted??null,options.cancelled??null,options.terminated??null,termId,options.cancelAtEnd??false,
  ]);
  await db.query(`INSERT INTO subscription_terms(org_id,id,subscription_id,plan_version_id,price_id,mode,period_start,period_end,effective_at)
    SELECT $1,$2,$3,v.id,CASE WHEN $4='paid' THEN p.id END,$4,$5,$6,$5
    FROM plan_versions v JOIN plan_prices p ON p.plan_version_id=v.id AND p.region='international'
    WHERE v.plan_code='growth' ORDER BY v.revision DESC,p.price_revision DESC LIMIT 1`,[
    f.orgId,termId,id,options.mode,options.start,options.end,
  ]);
  return { ...f, subscriptionId:id, termId };
}
async function policy(db: Client, f: Fixture, at = new Date()) {
  return (await db.query("SELECT * FROM ordyn_private.subscription_policy($1,$2)",[f.orgId,at])).rows[0];
}
async function writeChange(f: Fixture) {
  return scoped(f,"owner","agency",tx=>tx.execute(sql`
    INSERT INTO change_requests(org_id,project_id,id,origin,description,status,created_by)
    VALUES(${f.orgId}::uuid,${f.projectId}::uuid,${randomUUID()}::uuid,'standalone','Synthetic lifecycle request','open',${f.identities.owner.actorId})
  `));
}

it("uses the exact trial boundary, reconciles expiry once and preserves authorized history", async () => {
  const start=date(-15), end=new Date(start.getTime()+14*day);
  const f=await fixtureWork(async db=>{
    const f=await subscription(db,{status:"trialing",mode:"trial",start,end});
    expect(await policy(db,f,new Date(end.getTime()-1))).toMatchObject({state:"trialing",new_work:true});
    expect(await policy(db,f,end)).toMatchObject({state:"expired",new_work:false,restriction_started_at:end});
    return f;
  });
  await expect(writeChange(f)).rejects.toMatchObject({cause:{code:"42501"}});
  await expect(fixtureWork(db=>db.query("SELECT ordyn_private.quota_assert($1,'active_projects',true)",[f.orgId])))
    .rejects.toThrow("SUBSCRIPTION_RESTRICTED");
  expect(await scoped(f,"manager","agency",tx=>readAgencyEntitlements(tx,f.orgId,"india")))
    .toMatchObject({state:"expired",features:{newWorkEligible:false,authorizedExports:false},access:{canRead:true,canManageBilling:false}});
  await Promise.all([1,2].map(()=>scoped(f,"owner","agency",tx=>readAgencyEntitlements(tx,f.orgId,"international"))));
  await fixtureWork(async db=>{
    expect((await db.query("SELECT status,restricted_at FROM subscriptions WHERE org_id=$1",[f.orgId])).rows[0])
      .toEqual({status:"restricted",restricted_at:end});
    expect((await db.query("SELECT count(*)::int AS count FROM audit_events WHERE org_id=$1 AND action='subscription.restricted'",[f.orgId])).rows[0].count).toBe(1);
  });
  await expect(fixtureWork(db=>db.query("SELECT ordyn_private.reconcile_subscription_lifecycle($1,$2)",[f.orgId,randomUUID()]))).rejects.toThrow("STALE_STATE");
  expect(await scoped(f,"owner","agency",tx=>readAgencyEntitlements(tx,f.orgId,"international")))
    .toMatchObject({state:"expired",access:{canRead:true,canExport:true,canManageBilling:true},features:{newWorkEligible:false}});
  expect((await scoped(f,"reviewer","client",tx=>tx.execute(sql`SELECT id FROM client_projects`))).rows).toEqual([{id:f.projectId}]);
  await expect(scoped(f,"manager","agency",tx=>tx.execute(sql`SELECT ordyn_private.agency_reconcile_lifecycle(${f.orgId}::uuid)`)))
    .rejects.toMatchObject({cause:{code:"42501"}});
});

it("admits active trial and paid work, allows seven-day grace, then restricts without extending the term", async () => {
  const {trial,paid,grace,late}=await fixtureWork(async db=>{
    const trialStart=date(-1);
    const trial=await subscription(db,{status:"trialing",mode:"trial",start:trialStart,end:new Date(trialStart.getTime()+14*day)});
    const paid=await subscription(db,{status:"active",mode:"paid",start:date(-1),end:date(29)});
    const grace=await subscription(db,{status:"past_due",mode:"paid",start:date(-31),end:date(-1),pastDue:date(-1)});
    const late=await subscription(db,{status:"past_due",mode:"paid",start:date(-38),end:date(-8),pastDue:date(-8)});
    expect(await policy(db,trial)).toMatchObject({state:"trialing",new_work:true});
    expect(await policy(db,paid)).toMatchObject({state:"active",new_work:true});
    expect(await policy(db,grace)).toMatchObject({state:"grace",new_work:true});
    const graceEnd=(await policy(db,grace)).grace_until as Date;
    expect(await policy(db,grace,new Date(graceEnd.getTime()-1))).toMatchObject({state:"grace",new_work:true});
    expect(await policy(db,grace,graceEnd)).toMatchObject({state:"restricted",new_work:false,restriction_started_at:graceEnd});
    expect(await policy(db,late)).toMatchObject({state:"restricted",new_work:false});
    for(const f of [trial,paid,grace]) await db.query("SELECT ordyn_private.quota_assert($1,'active_projects',true)",[f.orgId]);
    return {trial,paid,grace,late};
  });
  for(const f of [trial,paid,grace]) await writeChange(f);
  expect(await scoped(grace,"owner","agency",tx=>readAgencyEntitlements(tx,grace.orgId,"international"))).toMatchObject({state:"grace",features:{newWorkEligible:true,aiEnabled:false}});
  await expect(writeChange(late)).rejects.toMatchObject({cause:{code:"42501"}});
  await expect(fixtureWork(db=>db.query("SELECT ordyn_private.quota_assert($1,'active_projects',true)",[late.orgId]))).rejects.toThrow("SUBSCRIPTION_RESTRICTED");
  expect(await scoped(late,"owner","agency",tx=>readAgencyEntitlements(tx,late.orgId,"india"))).toMatchObject({state:"restricted",access:{canExport:true}});
});

it("allows scheduled cancellation until period end and retains the original restriction deadline", async () => {
  const {scheduled,cancelled,confirmed,conflicting}=await fixtureWork(async db=>{
    const scheduled=await subscription(db,{status:"active",mode:"paid",start:date(-1),end:date(29),cancelAtEnd:true});
    const end=date(-1);
    const cancelled=await subscription(db,{status:"active",mode:"paid",start:date(-31),end,cancelAtEnd:true});
    const confirmed=await subscription(db,{status:"cancelled",mode:"paid",start:date(-31),end,cancelAtEnd:true,cancelled:date(-5)});
    const conflicting=await subscription(db,{status:"cancelled",mode:"paid",start:date(-1),end:date(29),cancelAtEnd:true,cancelled:date(-1)});
    expect(await policy(db,scheduled)).toMatchObject({state:"active",new_work:true});
    expect(await policy(db,cancelled)).toMatchObject({state:"cancelled",new_work:false,restriction_started_at:end});
    expect(await policy(db,confirmed)).toMatchObject({state:"cancelled",new_work:false,restriction_started_at:end});
    expect(await policy(db,conflicting)).toMatchObject({state:"unavailable",new_work:false,restriction_started_at:null});
    return {scheduled,cancelled,confirmed,conflicting};
  });
  await writeChange(scheduled);
  await expect(writeChange(cancelled)).rejects.toMatchObject({cause:{code:"42501"}});
  expect(await scoped(cancelled,"owner","agency",tx=>readAgencyEntitlements(tx,cancelled.orgId,"india"))).toMatchObject({state:"cancelled",access:{canExport:true}});
  expect(await scoped(cancelled,"owner","agency",tx=>readAgencyEntitlements(tx,cancelled.orgId,"india"))).toMatchObject({state:"cancelled"});
  expect(await scoped(confirmed,"owner","agency",tx=>readAgencyEntitlements(tx,confirmed.orgId,"india"))).toMatchObject({state:"cancelled"});
  expect(await scoped(conflicting,"owner","agency",tx=>readAgencyEntitlements(tx,conflicting.orgId,"india"))).toMatchObject({state:"unavailable"});
  await fixtureWork(async db=>{
    expect((await db.query("SELECT count(*)::int AS count FROM audit_events WHERE org_id=$1 AND action='subscription.restricted'",[cancelled.orgId])).rows[0].count).toBe(1);
    expect((await db.query("SELECT status,restricted_at FROM subscriptions WHERE org_id=$1",[conflicting.orgId])).rows[0]).toEqual({status:"cancelled",restricted_at:null});
  });
});

it("limits confirmed termination to the owner/admin 30-day export opportunity", async () => {
  const {inside,outside}=await fixtureWork(async db=>{
    const inside=await subscription(db,{status:"terminated",mode:"paid",start:date(-31),end:date(-1),terminated:date(-1)});
    const outside=await subscription(db,{status:"terminated",mode:"paid",start:date(-62),end:date(-32),terminated:date(-32)});
    // Elevate one synthetic member and restore its MFA-assured session after
    // the existing privilege-change trigger invalidates the prior session.
    const admin=inside.identities.manager;
    await db.query("UPDATE memberships SET role='admin' WHERE org_id=$1 AND id=$2",[inside.orgId,admin.membershipId]);
    await db.query("UPDATE auth_users SET two_factor_enabled=true WHERE id=$1",[admin.actorId]);
    await db.query("INSERT INTO auth_sessions(id,user_id,token,expires_at) VALUES($1,$2,$3,now()+interval '1 day')",[admin.sessionId,admin.actorId,randomUUID()]);
    await db.query("INSERT INTO session_assurance(session_id,user_id,authenticated_at,mfa_verified_at) VALUES($1,$2,now(),now())",[admin.sessionId,admin.actorId]);
    return {inside,outside};
  });
  expect(await scoped(inside,"owner","agency",tx=>readAgencyEntitlements(tx,inside.orgId,"india"))).toMatchObject({state:"terminated",access:{canRead:true,canExport:true,canManageBilling:false}});
  expect(await scoped(inside,"manager","agency",tx=>readAgencyEntitlements(tx,inside.orgId,"india"))).toMatchObject({state:"terminated",access:{canRead:true,canExport:true,canManageBilling:false}});
  expect((await scoped(inside,"owner","agency",tx=>tx.execute(sql`SELECT id FROM projects`))).rows).toHaveLength(2);
  await expect(scoped(inside,"contributor","agency",tx=>tx.execute(sql`SELECT id FROM projects`))).rejects.toThrow("Scope unavailable");
  await expect(scoped(inside,"reviewer","client",tx=>tx.execute(sql`SELECT id FROM client_projects`))).rejects.toThrow("Scope unavailable");
  await expect(scoped(outside,"owner","agency",tx=>tx.execute(sql`SELECT id FROM projects`))).rejects.toThrow("Scope unavailable");
  await expect(scoped(inside,"owner","agency",tx=>readAgencyEntitlements(tx,outside.orgId,"india"))).rejects.toThrow("Scope unavailable");
  await expect(writeChange(inside)).rejects.toMatchObject({cause:{code:"42501"}});
  await fixtureWork(async db=>{
    expect((await db.query("SELECT count(*)::int AS count FROM projects WHERE org_id IN ($1,$2)",[inside.orgId,outside.orgId])).rows[0].count).toBe(4);
  });
});

it("fails closed for missing and inconsistent terms without hiding authorized records", async () => {
  const {missing,malformed}=await fixtureWork(async db=>{
    const missing=await createTenantFixture(db,"missing-lifecycle");
    const malformed=await subscription(db,{status:"past_due",mode:"paid",start:date(-1),end:date(29)});
    expect(await policy(db,missing)).toMatchObject({state:"unavailable",new_work:false});
    expect(await policy(db,malformed)).toMatchObject({state:"unavailable",new_work:false});
    return {missing,malformed};
  });
  for(const f of [missing,malformed]) {
    expect(await scoped(f,"owner","agency",tx=>readAgencyEntitlements(tx,f.orgId,"india"))).toMatchObject({state:"unavailable",access:{canRead:true,canExport:true}});
    await expect(writeChange(f)).rejects.toMatchObject({cause:{code:"42501"}});
  }
});

async function pendingReview(db: Client, f: Fixture, published: Date, expires: Date | null) {
  const base=[f.orgId,f.projectId], actor=f.identities.owner.actorId;
  const version=randomUUID(), deliverable=randomUUID(), obligation=randomUUID(), review=randomUUID();
  await db.query("INSERT INTO scope_versions(org_id,project_id,id,version_no,status,summary,inclusions,exclusions,dependencies,total_net,currency_code,currency_exponent,canonical_version,created_by) VALUES($1,$2,$3,1,'draft','Lifecycle fixture','','','',0,'USD',2,1,$4)",[...base,version,actor]);
  await db.query("INSERT INTO deliverables(org_id,project_id,id,stable_number,created_by) VALUES($1,$2,$3,1,$4)",[...base,deliverable,actor]);
  await db.query("INSERT INTO review_obligations(org_id,project_id,id,deliverable_id,obligation_no,state) VALUES($1,$2,$3,$4,1,'planned')",[...base,obligation,deliverable]);
  await db.query("INSERT INTO scope_deliverables(org_id,project_id,scope_version_id,deliverable_id,obligation_id,sort_order,name,description,acceptance_criteria,inclusions,exclusions,dependencies,required,included,revision_limit,revision_unlimited) VALUES($1,$2,$3,$4,$5,0,'Example','','','','','',true,true,1,false)",[...base,version,deliverable,obligation]);
  await db.query("UPDATE scope_versions SET status='pending',terms_hash=$4,published_at=$5 WHERE (org_id,project_id,id)=($1,$2,$3)",[...base,version,Buffer.alloc(32,1),published]);
  await db.query("INSERT INTO review_requests(org_id,project_id,id,kind,scope_version_id,state,published_at,expires_at,created_by) VALUES($1,$2,$3,'scope',$4,'pending',$5,$6,$7)",[...base,review,version,published,expires,actor]);
  return review;
}

it("permits only assigned, previously published decisions within the 30-day transition and their own deadline", async () => {
  const cases=await fixtureWork(async db=>{
    const inputs=[
      {end:date(-1),published:date(-2),expires:null,allowed:true},
      {end:date(-31),published:date(-32),expires:null,allowed:false},
      {end:date(-2),published:date(-1),expires:null,allowed:false},
      {end:date(-1),published:date(-3),expires:date(-2),allowed:false},
    ];
    const result=[];
    for(const input of inputs){
      const f=await subscription(db,{status:"trialing",mode:"trial",start:new Date(input.end.getTime()-14*day),end:input.end});
      result.push({f,review:await pendingReview(db,f,input.published,input.expires),allowed:input.allowed});
    }
    return result;
  });
  for(const {f,review,allowed} of cases){
    await scoped(f,"approver","client",async tx=>{
      expect((await tx.execute(sql`SELECT ordyn_private.client_decision_window(${f.orgId}::uuid,${f.projectId}::uuid,${review}::uuid) AS allowed`)).rows[0].allowed).toBe(allowed);
      expect((await tx.execute(sql`SELECT ordyn_private.client_decision_window(${f.orgId}::uuid,${f.unassignedProjectId}::uuid,${review}::uuid) AS allowed`)).rows[0].allowed).toBe(false);
      expect((await tx.execute(sql`SELECT ordyn_private.client_decision_window(${cases[0].f.orgId}::uuid,${cases[0].f.projectId}::uuid,${cases[0].review}::uuid) AS allowed`)).rows[0].allowed).toBe(f.orgId===cases[0].f.orgId);
    });
  }
});
