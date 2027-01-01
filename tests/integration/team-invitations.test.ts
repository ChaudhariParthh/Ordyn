import { createHash, randomUUID } from "node:crypto";
import { loadEnvFile } from "node:process";
import { Client } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { sql } from "drizzle-orm";
import { expect, it } from "vitest";
import { createTenantFixture } from "../fixtures/database";
import { bindScope } from "../../src/server/db/scope";
import { readTeam, commandInvitation } from "../../src/server/db/team";
import type { InvitationCommand } from "../../src/server/db/team-contract";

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


function digest(token:string) {return createHash("sha256").update(token).digest();}
function issue(f:Fixture,email:string,intent=randomUUID()):Extract<InvitationCommand,{op:"invite"}> {
  return {op:"invite",orgId:f.orgId,email,role:"manager",intent};
}
it("reserves the final seat atomically, deduplicates, resends and releases without leaking tokens",async()=>{
  const f=await admin(db=>fixture(db));
  for(let n=0;n<6;n++){
    const input=issue(f,randomUUID()+"@example.invalid");
    await scoped(f,"owner",tx=>commandInvitation(tx,input,digest(input.intent)));
  }
  const candidates=[issue(f,"one-"+randomUUID()+"@example.invalid"),issue(f,"two-"+randomUUID()+"@example.invalid")];
  const results=await Promise.allSettled(candidates.map(input=>scoped(f,"owner",tx=>commandInvitation(tx,input,digest(input.intent)))));
  expect(results.filter(r=>r.status==="fulfilled")).toHaveLength(1);
  expect(results.filter(r=>r.status==="rejected").map(r=>r.reason.cause?.message)).toEqual(["QUOTA_EXCEEDED"]);
  const index=results.findIndex(r=>r.status==="fulfilled"), input=candidates[index];
  const first=await scoped(f,"owner",tx=>commandInvitation(tx,input,digest(input.intent)));
  expect(first.deliver).toBe(true);
  await expect(scoped(f,"owner",tx=>commandInvitation(tx,{...input,email:"changed@example.invalid"},digest(input.intent)))).rejects.toMatchObject({cause:{message:"IDEMPOTENCY_CONFLICT"}});
  await expect(scoped(f,"owner",tx=>commandInvitation(tx,{...input,intent:randomUUID()},digest(randomUUID())))).rejects.toMatchObject({cause:{message:"DUPLICATE_REFERENCE"}});
  const resend={op:"resend",orgId:f.orgId,invitationId:first.id,intent:randomUUID()} as const;
  const replacement=await scoped(f,"owner",tx=>commandInvitation(tx,resend,digest(resend.intent)));
  expect(replacement.id).not.toBe(first.id);
  expect(await scoped(f,"owner",tx=>commandInvitation(tx,resend,digest(resend.intent)))).toEqual(replacement);
  const team=await scoped(f,"owner",tx=>readTeam(tx,f.orgId));
  expect(team.members).toHaveLength(3);
  expect(team.invitations.filter(i=>i.status==="pending")).toHaveLength(7);
  expect(team.invitations.find(i=>i.id===first.id)?.status).toBe("revoked");
  expect(JSON.stringify(team)).not.toContain("token_digest");
  const revoke={op:"revoke",orgId:f.orgId,invitationId:replacement.id,intent:randomUUID()} as const;
  await scoped(f,"owner",tx=>commandInvitation(tx,revoke,null));
  expect(await scoped(f,"owner",tx=>commandInvitation(tx,revoke,null))).toMatchObject({status:"revoked",deliver:false});
  expect(await scoped(f,"owner",tx=>commandInvitation(tx,resend,digest(resend.intent)))).toMatchObject({deliver:false});
  await admin(async db=>{
    expect((await db.query("SELECT committed,reserved FROM usage_counters WHERE org_id=$1 AND metric='agency_seats'",[f.orgId])).rows).toEqual([{committed:"3",reserved:"6"}]);
    expect((await db.query("SELECT count(*)::int AS count FROM audit_events WHERE org_id=$1 AND action LIKE 'team.invitation.%'",[f.orgId])).rows[0].count).toBe(9);
  });
});

it("binds invitations to identity, rejects wrong/replaced links and consumes a seat once",async()=>{
  const f=await admin(db=>fixture(db));
  const email=randomUUID()+"@example.invalid", actor=randomUUID(), sid=randomUUID();
  await admin(async db=>{
    await db.query("INSERT INTO auth_users(id,name,email,email_verified) VALUES($1,'Invite guest',$2,true)",[actor,email]);
    await db.query("INSERT INTO auth_sessions(id,user_id,token,expires_at) VALUES($1,$2,$3,now()+interval '1 day')",[sid,actor,randomUUID()]);
  });
  const input=issue(f,email);
  const first=await scoped(f,"owner",tx=>commandInvitation(tx,input,digest(input.intent)));
  const resend={op:"resend",orgId:f.orgId,invitationId:first.id,intent:randomUUID()} as const;
  const next=await scoped(f,"owner",tx=>commandInvitation(tx,resend,digest(resend.intent)));
  const auth=new Client({connectionString:connection("auth_runtime")});
  await auth.connect();
  try {
    await expect(auth.query("SELECT * FROM ordyn_private.redeem($1,$2,$3)",[actor,sid,digest(input.intent)])).rejects.toThrow();
    await expect(auth.query("SELECT * FROM ordyn_private.redeem($1,$2,$3)",[f.identities.manager.actorId,f.identities.manager.sessionId,digest(resend.intent)])).rejects.toThrow();
    const redeem=()=>auth.query("SELECT * FROM ordyn_private.redeem($1,$2,$3)",[actor,sid,digest(resend.intent)]);
    expect((await redeem()).rows).toEqual([{org:f.orgId,portal:"agency"}]);
    expect((await redeem()).rows).toEqual([{org:f.orgId,portal:"agency"}]);
  }finally{await auth.end();}
  await admin(async db=>{
    expect((await db.query("SELECT intended_user_id,status FROM invitations WHERE org_id=$1 AND id=$2",[f.orgId,next.id])).rows).toEqual([{intended_user_id:actor,status:"accepted"}]);
    expect((await db.query("SELECT committed,reserved FROM usage_counters WHERE org_id=$1 AND metric='agency_seats'",[f.orgId])).rows).toEqual([{committed:"4",reserved:"0"}]);
    expect((await db.query("SELECT count(*)::int AS count FROM project_client_access WHERE org_id=$1",[f.orgId])).rows[0].count).toBe(2);
  });
});

it("rejects unauthorized and foreign commands, expires invitations and protects the owner",async()=>{
  const [f,other,expired]=await admin(async db=>[await fixture(db),await fixture(db),await fixture(db,true)]);
  const input=issue(f,randomUUID()+"@example.invalid");
  await expect(scoped(f,"manager",tx=>commandInvitation(tx,input,digest(input.intent)))).rejects.toMatchObject({cause:{code:"42501"}});
  await expect(scoped(other,"owner",tx=>commandInvitation(tx,input,digest(input.intent)))).rejects.toMatchObject({cause:{code:"42501"}});
  const blocked=issue(expired,randomUUID()+"@example.invalid");
  await expect(scoped(expired,"owner",tx=>commandInvitation(tx,blocked,digest(blocked.intent)))).rejects.toMatchObject({cause:{message:"SUBSCRIPTION_RESTRICTED"}});
  const initial=await scoped(f,"owner",tx=>commandInvitation(tx,input,digest(input.intent)));
  await admin(db=>db.query("UPDATE invitations SET expires_at=now()-interval '1 second' WHERE org_id=$1 AND id=$2",[f.orgId,initial.id]));
  expect((await scoped(f,"owner",tx=>readTeam(tx,f.orgId))).invitations[0].status).toBe("expired");
  const resend={op:"resend",orgId:f.orgId,invitationId:initial.id,intent:randomUUID()} as const;
  const renewed=await scoped(f,"owner",tx=>commandInvitation(tx,resend,digest(resend.intent)));
  expect(renewed).toMatchObject({status:"pending"});
  await admin(db=>db.query("UPDATE subscriptions SET status='restricted',restricted_at=now() WHERE org_id=$1",[f.orgId]));
  const revoke={op:"revoke",orgId:f.orgId,invitationId:renewed.id,intent:randomUUID()} as const;
  expect(await scoped(f,"owner",tx=>commandInvitation(tx,revoke,null))).toMatchObject({status:"revoked",deliver:false});
  await expect(admin(db=>db.query("UPDATE memberships SET role='manager' WHERE org_id=$1 AND id=$2",[f.orgId,f.identities.owner.membershipId]))).rejects.toMatchObject({code:"23514"});
  await expect(admin(db=>db.query("UPDATE memberships SET status='revoked',revoked_at=now() WHERE org_id=$1 AND id=$2",[f.orgId,f.identities.owner.membershipId]))).rejects.toMatchObject({code:"23514"});
  await scoped(f,"owner",async tx=>{
    const {rows}=await tx.execute(sql`SELECT has_table_privilege(current_user,'public.memberships','UPDATE') AS direct_write`);
    expect(rows[0]).toEqual({direct_write:false});
  });
});

it("allows verified administrators to invite ordinary agency roles without owner escalation",async()=>{
  const f=await admin(async db=>{
    const f=await fixture(db), actor=f.identities.contributor;
    await db.query("UPDATE memberships SET role='admin' WHERE org_id=$1 AND id=$2",[f.orgId,actor.membershipId]);
    await db.query("UPDATE auth_users SET two_factor_enabled=true WHERE id=$1",[actor.actorId]);
    actor.sessionId=randomUUID();
    await db.query("INSERT INTO auth_sessions(id,user_id,token,expires_at) VALUES($1,$2,$3,now()+interval '1 day')",[actor.sessionId,actor.actorId,randomUUID()]);
    await db.query("INSERT INTO session_assurance(session_id,user_id,authenticated_at) VALUES($1,$2,now())",[actor.sessionId,actor.actorId]);
    return f;
  });
  const input=issue(f,randomUUID()+"@example.invalid");
  await expect(scoped(f,"contributor",tx=>commandInvitation(tx,input,digest(input.intent)))).rejects.toThrow("Scope unavailable");
  await admin(db=>db.query("UPDATE session_assurance SET mfa_verified_at=now() WHERE session_id=$1",[f.identities.contributor.sessionId]));
  expect(await scoped(f,"contributor",tx=>commandInvitation(tx,input,digest(input.intent)))).toMatchObject({role:"manager",status:"pending"});
  await expect(scoped(f,"contributor",tx=>tx.execute(sql`select ordyn_private.agency_invitation_command(${f.orgId}::uuid,'invite',NULL,'escalation@example.invalid','owner',${digest(randomUUID())},${randomUUID()}::uuid)`))).rejects.toMatchObject({cause:{message:"INVALID_INPUT"}});
});
