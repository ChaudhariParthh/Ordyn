import { randomUUID } from "node:crypto";
import { loadEnvFile } from "node:process";
import { Client } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { sql } from "drizzle-orm";
import { expect, it } from "vitest";
import { createTenantFixture } from "../fixtures/database";
import { bindScope } from "../../src/server/db/scope";
import { readTeam, commandMember } from "../../src/server/db/team";
import type { MemberCommand } from "../../src/server/db/team-contract";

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



async function newSession(db:Client,f:Fixture,who:keyof Fixture["identities"],mfa=false) {
  const identity=f.identities[who];
  identity.sessionId=randomUUID();
  await db.query("INSERT INTO auth_sessions(id,user_id,token,expires_at) VALUES($1,$2,$3,now()+interval '1 day')",[identity.sessionId,identity.actorId,randomUUID()]);
  await db.query("INSERT INTO session_assurance(session_id,user_id,authenticated_at,mfa_verified_at) VALUES($1,$2,now(),CASE WHEN $3 THEN now() END)",[identity.sessionId,identity.actorId,mfa]);
}
async function row(f:Fixture,target:keyof Fixture["identities"],by:keyof Fixture["identities"]="owner") {
  const team=await scoped(f,by,tx=>readTeam(tx,f.orgId));
  return team.members.find(m=>m.id===f.identities[target].membershipId)!;
}
function change(f:Fixture,m:{id:string;guard:string},role:"admin"|"manager"|"contributor"|"finance"):Extract<MemberCommand,{op:"change_role"}> {
  return {op:"change_role",orgId:f.orgId,membershipId:m.id,guard:m.guard,intent:randomUUID(),role};
}
function revoke(f:Fixture,m:{id:string;guard:string}):Extract<MemberCommand,{op:"revoke"}> {
  return {op:"revoke",orgId:f.orgId,membershipId:m.id,guard:m.guard,intent:randomUUID(),reason:"Membership ended"};
}

it("changes roles and revokes seats exactly once with stale guards and immediate session/assignment denial",async()=>{
  const f=await admin(db=>fixture(db));
  const original=await row(f,"contributor");
  const input=change(f,original,"manager");
  const save=()=>scoped(f,"owner",tx=>commandMember(tx,input));
  const results=await Promise.all([save(),save()]);
  expect(results[0]).toEqual(results[1]);
  expect(results[0]).toMatchObject({role:"manager",status:"enabled"});
  await expect(scoped(f,"contributor",tx=>readTeam(tx,f.orgId))).rejects.toThrow("Scope unavailable");
  await expect(scoped(f,"owner",tx=>commandMember(tx,{...input,role:"finance"}))).rejects.toMatchObject({cause:{message:"IDEMPOTENCY_CONFLICT"}});
  await expect(scoped(f,"owner",tx=>commandMember(tx,{...input,intent:randomUUID()}))).rejects.toMatchObject({cause:{message:"STALE_STATE"}});
  await admin(db=>newSession(db,f,"contributor"));
  expect(await scoped(f,"contributor",tx=>tx.execute(sql`select ordyn_private.agency_project(${f.orgId}::uuid,${f.projectId}::uuid) as allowed`))).toMatchObject({rows:[{allowed:true}]});
  const removal=revoke(f,await row(f,"contributor"));
  const remove=()=>scoped(f,"owner",tx=>commandMember(tx,removal));
  const revoked=await Promise.all([remove(),remove()]);
  expect(revoked[0]).toEqual(revoked[1]);
  expect(revoked[0]).toMatchObject({status:"revoked"});
  await expect(scoped(f,"contributor",tx=>readTeam(tx,f.orgId))).rejects.toThrow("Scope unavailable");
  await admin(async db=>{
    expect((await db.query("SELECT committed,reserved FROM usage_counters WHERE org_id=$1 AND metric='agency_seats'",[f.orgId])).rows).toEqual([{committed:"2",reserved:"0"}]);
    expect((await db.query("SELECT count(*)::int AS count FROM project_agency_access WHERE org_id=$1 AND membership_id=$2 AND revoked_at IS NULL",[f.orgId,original.id])).rows[0].count).toBe(0);
    expect((await db.query("SELECT count(*)::int AS count FROM project_client_access WHERE org_id=$1",[f.orgId])).rows[0].count).toBe(2);
    expect((await db.query("SELECT count(*)::int AS count FROM audit_events WHERE org_id=$1 AND action LIKE 'team.member.%'",[f.orgId])).rows[0].count).toBe(2);
  });
});

it("enforces roles, fresh MFA, owner creation prohibition, cross tenant scope and accountable manager retention",async()=>{
  const [f,other]=await admin(async db=>{
    const f=await fixture(db), actor=f.identities.contributor;
    await db.query("UPDATE memberships SET role='admin' WHERE org_id=$1 AND id=$2",[f.orgId,actor.membershipId]);
    await db.query("UPDATE auth_users SET two_factor_enabled=true WHERE id=$1",[actor.actorId]);
    await newSession(db,f,"contributor",true);
    return [f,await fixture(db)];
  });
  const owner=await row(f,"owner"), manager=await row(f,"manager");
  await expect(scoped(f,"contributor",tx=>commandMember(tx,change(f,owner,"admin")))).rejects.toMatchObject({cause:{code:"42501"}});
  await expect(scoped(f,"manager",tx=>commandMember(tx,change(f,owner,"admin")))).rejects.toMatchObject({cause:{code:"42501"}});
  await expect(scoped(other,"owner",tx=>commandMember(tx,change(f,manager,"admin")))).rejects.toMatchObject({cause:{code:"42501"}});
  await expect(scoped(f,"owner",tx=>commandMember(tx,revoke(f,manager)))).rejects.toMatchObject({cause:{message:"ACCOUNTABLE_MANAGER"}});
  await expect(scoped(f,"owner",tx=>commandMember(tx,change(f,manager,"finance")))).rejects.toMatchObject({cause:{message:"ACCOUNTABLE_MANAGER"}});
  await expect(scoped(f,"contributor",tx=>tx.execute(sql`select ordyn_private.agency_member_command(${f.orgId}::uuid,${manager.id}::uuid,'change_role','owner',NULL,${manager.guard},${randomUUID()}::uuid)`))).rejects.toMatchObject({cause:{message:"INVALID_INPUT"}});
  await admin(db=>db.query("UPDATE auth_sessions SET created_at=now()-interval '11 minutes' WHERE id=$1",[f.identities.contributor.sessionId]));
  await expect(scoped(f,"contributor",tx=>commandMember(tx,change(f,manager,"admin")))).rejects.toMatchObject({cause:{message:"REAUTH_REQUIRED"}});
  await admin(db=>newSession(db,f,"contributor",true));
  expect(await scoped(f,"contributor",tx=>commandMember(tx,change(f,manager,"admin")))).toMatchObject({role:"admin"});
  // Promotion invalidates the prior manager session; a new first-factor session still requires MFA.
  await admin(db=>newSession(db,f,"manager",false));
  await expect(scoped(f,"manager",tx=>readTeam(tx,f.orgId))).rejects.toThrow("Scope unavailable");
});

it("serializes concurrent owner demotions, refuses the final owner and permits restricted security removal",async()=>{
  const f=await admin(async db=>{
    const f=await fixture(db), actor=f.identities.contributor;
    await db.query("UPDATE memberships SET role='owner' WHERE org_id=$1 AND id=$2",[f.orgId,actor.membershipId]);
    await db.query("UPDATE auth_users SET two_factor_enabled=true WHERE id=$1",[actor.actorId]);
    await newSession(db,f,"contributor",true);
    return f;
  });
  const owner=await row(f,"owner"), second=await row(f,"contributor");
  const outcomes=await Promise.allSettled([
    scoped(f,"owner",tx=>commandMember(tx,change(f,second,"admin"))),
    scoped(f,"contributor",tx=>commandMember(tx,change(f,owner,"admin"))),
  ]);
  expect(outcomes.filter(v=>v.status==="fulfilled")).toHaveLength(1);
  const loser=outcomes.find((value):value is PromiseRejectedResult=>value.status==="rejected");
  expect(["FORBIDDEN","Scope unavailable for the current session"]).toContain(loser?.reason.cause?.message??loser?.reason.message);
  const survivor=outcomes[0].status==="fulfilled"?"owner":"contributor";
  const demoted=survivor==="owner"?"contributor":"owner";
  const sole=await row(f,survivor,survivor);
  await expect(scoped(f,survivor,tx=>commandMember(tx,change(f,sole,"admin")))).rejects.toMatchObject({cause:{message:"LAST_OWNER"}});
  await expect(scoped(f,survivor,tx=>commandMember(tx,revoke(f,sole)))).rejects.toMatchObject({cause:{message:"LAST_OWNER"}});
  await admin(db=>db.query("UPDATE subscriptions SET status='restricted',restricted_at=now() WHERE org_id=$1",[f.orgId]));
  const target=await row(f,demoted,survivor);
  await expect(scoped(f,survivor,tx=>commandMember(tx,change(f,target,"manager")))).rejects.toMatchObject({cause:{message:"SUBSCRIPTION_RESTRICTED"}});
  // The first fixture owner is accountable for a project; use the second fixture
  // for an independent restricted removal of an unassigned-capable contributor.
  const restricted=await admin(async db=>{
    const result=await fixture(db,true);
    return result;
  });
  const guest=await row(restricted,"contributor");
  expect(await scoped(restricted,"owner",tx=>commandMember(tx,revoke(restricted,guest)))).toMatchObject({status:"revoked"});
  await admin(async db=>{
    expect((await db.query("SELECT count(*)::int AS count FROM memberships WHERE org_id=$1 AND role='owner' AND status='enabled'",[f.orgId])).rows[0].count).toBe(1);
  });
});
