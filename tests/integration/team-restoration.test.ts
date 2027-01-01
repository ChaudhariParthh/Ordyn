import { randomUUID } from "node:crypto";
import { loadEnvFile } from "node:process";
import { Client } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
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



async function row(f:Fixture,target:keyof Fixture["identities"],by:keyof Fixture["identities"]="owner") {
  const team=await scoped(f,by,tx=>readTeam(tx,f.orgId));
  return team.members.find(m=>m.id===f.identities[target].membershipId)!;
}
function revoke(f:Fixture,m:{id:string;guard:string}):Extract<MemberCommand,{op:"revoke"}> {
  return {op:"revoke",orgId:f.orgId,membershipId:m.id,guard:m.guard,intent:randomUUID(),reason:"Membership ended"};
}


it("restores non-owner membership through atomic quota reservation and preserves revoked assignments",async()=>{
  const f=await admin(db=>fixture(db));
  const original=await row(f,"contributor");
  const removed=await scoped(f,"owner",tx=>commandMember(tx,revoke(f,original)));
  const restore={op:"restore",orgId:f.orgId,membershipId:removed.id,guard:removed.guard,intent:randomUUID(),reason:"Rejoined"} as const;
  const run=()=>scoped(f,"owner",tx=>commandMember(tx,restore));
  const results=await Promise.all([run(),run()]);
  expect(results[0]).toEqual(results[1]);expect(results[0]).toMatchObject({status:"enabled",role:"contributor"});
  await expect(scoped(f,"owner",tx=>commandMember(tx,{...restore,intent:randomUUID()}))).rejects.toMatchObject({cause:{message:"STALE_STATE"}});
  await admin(async db=>{
    expect((await db.query("SELECT committed,reserved FROM usage_counters WHERE org_id=$1 AND metric='agency_seats'",[f.orgId])).rows).toEqual([{committed:"3",reserved:"0"}]);
    expect((await db.query("SELECT count(*)::int AS count FROM project_agency_access WHERE org_id=$1 AND membership_id=$2 AND revoked_at IS NULL",[f.orgId,removed.id])).rows[0].count).toBe(0);
  });
});
it("restores a former owner only as administrator, and rolls back restoration over quota",async()=>{
  const f=await admin(async db=>{
    const f=await fixture(db), actor=f.identities.contributor;
    await db.query("UPDATE auth_users SET two_factor_enabled=true WHERE id=$1",[actor.actorId]);
    await db.query("UPDATE memberships SET role='owner',status='revoked',revoked_at=now(),updated_at=now() WHERE org_id=$1 AND id=$2",[f.orgId,actor.membershipId]);
    return f;
  });
  const member=await row(f,"contributor");
  await admin(async db=>{
    for(let n=0;n<8;n++)await db.query("INSERT INTO invitations(org_id,id,kind,email,agency_role,token_digest,expires_at,status,created_by) VALUES($1,gen_random_uuid(),'agency',$2,'manager',sha256(convert_to($2,'UTF8')),now()+interval '1 hour','pending',$3)",[f.orgId,randomUUID()+"@example.invalid",f.identities.owner.actorId]);
  });
  const input={op:"restore",orgId:f.orgId,membershipId:member.id,guard:member.guard,intent:randomUUID(),reason:"Return"} as const;
  await expect(scoped(f,"owner",tx=>commandMember(tx,input))).rejects.toMatchObject({cause:{message:"QUOTA_EXCEEDED"}});
  expect(await row(f,"contributor")).toMatchObject({status:"revoked",role:"owner"});
  await admin(db=>db.query("UPDATE invitations SET status='revoked',revoked_at=now() WHERE org_id=$1 AND id=(SELECT id FROM invitations WHERE org_id=$1 LIMIT 1)",[f.orgId]));
  expect(await scoped(f,"owner",tx=>commandMember(tx,input))).toMatchObject({status:"enabled",role:"admin"});
});
it("paginates and filters history with cursors bound to the actor, tenant and filters",async()=>{
  const f=await admin(async db=>{
    const f=await fixture(db);
    for(let n=0;n<54;n++){
      const id=randomUUID();
      await db.query("INSERT INTO auth_users(id,name,email,email_verified) VALUES($1,$2,$3,true)",[id,"History "+String(n).padStart(2,"0"),id+"@example.invalid"]);
      await db.query("INSERT INTO memberships(org_id,id,user_id,role,status,joined_at,revoked_at,created_by) VALUES($1,gen_random_uuid(),$2,'contributor','revoked',now(),now(),$3)",[f.orgId,id,f.identities.owner.actorId]);
      await db.query("INSERT INTO invitations(org_id,id,kind,email,agency_role,token_digest,expires_at,status,created_by,revoked_at) VALUES($1,gen_random_uuid(),'agency',$2,'manager',sha256(convert_to($2,'UTF8')),now()+interval '1 hour','revoked',$3,now())",[f.orgId,"history-"+id+"@example.invalid",f.identities.owner.actorId]);
    }
    return f;
  });
  const first=await scoped(f,"owner",tx=>readTeam(tx,f.orgId,{memberStatus:"revoked",memberSearch:"History"}));
  expect(first.members).toHaveLength(50);expect(first.ownerCount).toBe(1);expect(first.nextMembers).toBeTruthy();
  const second=await scoped(f,"owner",tx=>readTeam(tx,f.orgId,{memberStatus:"revoked",memberSearch:"History",memberAfter:first.nextMembers}));
  expect(second.members).toHaveLength(4);expect(second.members.some(r=>first.members.some(m=>r.id===m.id))).toBe(false);
  await expect(scoped(f,"owner",tx=>readTeam(tx,f.orgId,{memberStatus:"enabled",memberAfter:first.nextMembers}))).rejects.toThrow("INVALID_CURSOR");
  await expect(scoped(f,"owner",tx=>readTeam(tx,f.orgId,{memberStatus:"revoked",memberSearch:"History",memberAfter:first.nextMembers+"x"}))).rejects.toThrow("INVALID_CURSOR");
  const inviteFirst=await scoped(f,"owner",tx=>readTeam(tx,f.orgId,{inviteStatus:"revoked",inviteSearch:"history-"}));
  expect(inviteFirst.invitations).toHaveLength(50);expect(inviteFirst.nextInvitations).toBeTruthy();
  const inviteSecond=await scoped(f,"owner",tx=>readTeam(tx,f.orgId,{inviteStatus:"revoked",inviteSearch:"history-",inviteAfter:inviteFirst.nextInvitations}));
  expect(inviteSecond.invitations).toHaveLength(4);expect(inviteSecond.invitations.some(r=>inviteFirst.invitations.some(i=>i.id===r.id))).toBe(false);
  await expect(scoped(f,"owner",tx=>readTeam(tx,f.orgId,{inviteStatus:"pending",inviteAfter:inviteFirst.nextInvitations}))).rejects.toThrow("INVALID_CURSOR");
});
