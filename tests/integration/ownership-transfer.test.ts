import { randomUUID } from "node:crypto";
import { loadEnvFile } from "node:process";
import { Client } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { expect, it } from "vitest";
import { createTenantFixture } from "../fixtures/database";
import { bindScope } from "../../src/server/db/scope";
import { commandOwnership, readOwnershipOffers, ownershipRecipient } from "../../src/server/db/ownership";
import type { TransferCommand } from "../../src/server/db/ownership-contract";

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

function initiate(f:Fixture,who:keyof Fixture["identities"]):TransferCommand {
  return {op:"initiate",orgId:f.orgId,toMembershipId:f.identities[who].membershipId,intent:randomUUID()};
}
async function enableMfa(db:Client,f:Fixture,who:keyof Fixture["identities"]) {
  const identity=f.identities[who];
  await db.query("UPDATE auth_users SET two_factor_enabled=true WHERE id=$1",[identity.actorId]);
  await newSession(db,f,who,true);
}

it("serializes offer initiation, enforces recipient identity and atomically transfers ownership with replay",async()=>{
  const f=await admin(async db=>{
    const f=await fixture(db);
    await enableMfa(db,f,"manager"); await enableMfa(db,f,"contributor");
    return f;
  });
  const inputs=[initiate(f,"manager"),initiate(f,"contributor")];
  const outcomes=await Promise.allSettled(inputs.map(input=>scoped(f,"owner",tx=>commandOwnership(tx,input))));
  expect(outcomes.filter(r=>r.status==="fulfilled")).toHaveLength(1);
  const loser=outcomes.find((r):r is PromiseRejectedResult=>r.status==="rejected");
  expect(loser?.reason.cause?.message).toBe("TRANSFER_PENDING");
  const index=outcomes.findIndex(r=>r.status==="fulfilled");
  const who=index===0?"manager":"contributor", other=index===0?"contributor":"manager";
  const offer=await scoped(f,"owner",tx=>commandOwnership(tx,inputs[index]));
  expect(offer).toMatchObject({state:"pending",notify:false});
  expect(Math.abs(Date.parse(offer.expiresAt)-Date.now()-86400000)).toBeLessThan(10000);
  expect(await scoped(f,"owner",tx=>ownershipRecipient(tx,f.orgId,offer.transferId))).toContain(who);
  expect(await scoped(f,other,tx=>readOwnershipOffers(tx,f.orgId))).toEqual([]);
  expect(await scoped(f,who,tx=>readOwnershipOffers(tx,f.orgId))).toMatchObject([{isRecipient:true,status:"pending"}]);
  const acceptance={op:"accept",orgId:f.orgId,transferId:offer.transferId,intent:randomUUID()} as const;
  await expect(scoped(f,other,tx=>commandOwnership(tx,acceptance))).rejects.toMatchObject({cause:{code:"42501"}});
  const before=await admin(async db=>(await db.query("SELECT role FROM memberships WHERE org_id=$1 AND id=$2",[f.orgId,f.identities.owner.membershipId])).rows[0].role);
  expect(before).toBe("owner");
  const accepts=await Promise.allSettled([scoped(f,who,tx=>commandOwnership(tx,acceptance)),scoped(f,who,tx=>commandOwnership(tx,acceptance))]);
  expect(accepts.filter(r=>r.status==="fulfilled")).toHaveLength(1);
  const rejected=accepts.find((r):r is PromiseRejectedResult=>r.status==="rejected");
  expect(["FORBIDDEN","Scope unavailable for the current session"]).toContain(rejected?.reason.cause?.message??rejected?.reason.message);
  await expect(scoped(f,"owner",tx=>readOwnershipOffers(tx,f.orgId))).rejects.toThrow("Scope unavailable");
  await expect(scoped(f,who,tx=>readOwnershipOffers(tx,f.orgId))).rejects.toThrow("Scope unavailable");
  await admin(db=>newSession(db,f,who,true));
  expect(await scoped(f,who,tx=>commandOwnership(tx,acceptance))).toMatchObject({state:"accepted",sessionRevoked:false,notify:false});
  expect(await scoped(f,who,tx=>commandOwnership(tx,{...acceptance,intent:randomUUID()}))).toMatchObject({state:"accepted",sessionRevoked:false});
  await admin(async db=>{
    expect((await db.query("SELECT role FROM memberships WHERE org_id=$1 AND id=$2",[f.orgId,f.identities.owner.membershipId])).rows).toEqual([{role:"admin"}]);
    expect((await db.query("SELECT role FROM memberships WHERE org_id=$1 AND id=$2",[f.orgId,f.identities[who].membershipId])).rows).toEqual([{role:"owner"}]);
    expect((await db.query("SELECT committed,reserved FROM usage_counters WHERE org_id=$1 AND metric='agency_seats'",[f.orgId])).rows).toEqual([{committed:"3",reserved:"0"}]);
    expect((await db.query("SELECT count(*)::int AS count FROM audit_events WHERE org_id=$1 AND action='ownership.accept'",[f.orgId])).rows[0].count).toBe(1);
  });
});

it("rejects admin initiation, cross-tenant access, expiry, revoked offers and stale membership authority",async()=>{
  const [f,other]=await admin(async db=>{
    const f=await fixture(db);
    await db.query("UPDATE memberships SET role='admin' WHERE org_id=$1 AND id=$2",[f.orgId,f.identities.contributor.membershipId]);
    await enableMfa(db,f,"contributor"); await enableMfa(db,f,"manager");
    return [f,await fixture(db)];
  });
  const input=initiate(f,"manager");
  await expect(scoped(f,"contributor",tx=>commandOwnership(tx,input))).rejects.toMatchObject({cause:{code:"42501"}});
  await expect(scoped(other,"owner",tx=>commandOwnership(tx,input))).rejects.toMatchObject({cause:{code:"42501"}});
  const first=await scoped(f,"owner",tx=>commandOwnership(tx,input));
  const accept=(id:string)=>scoped(f,"manager",tx=>commandOwnership(tx,{orgId:f.orgId,op:"accept",transferId:id,intent:randomUUID()}));
  await admin(db=>db.query("UPDATE ownership_transfers SET expires_at=now()-interval '1 second' WHERE org_id=$1 AND id=$2",[f.orgId,first.transferId]));
  await expect(accept(first.transferId)).rejects.toMatchObject({cause:{message:"EXPIRED"}});
  const second=await scoped(f,"owner",tx=>commandOwnership(tx,initiate(f,"manager")));
  const cancellation={orgId:f.orgId,op:"cancel",transferId:second.transferId,intent:randomUUID()} as const;
  const cancelled=await scoped(f,"owner",tx=>commandOwnership(tx,cancellation));
  expect(await scoped(f,"owner",tx=>commandOwnership(tx,cancellation))).toEqual(cancelled);
  await expect(accept(second.transferId)).rejects.toMatchObject({cause:{message:"STALE_OFFER"}});
  const third=await scoped(f,"owner",tx=>commandOwnership(tx,initiate(f,"manager")));
  await admin(db=>db.query("UPDATE memberships SET updated_at=updated_at+interval '1 second' WHERE org_id=$1 AND id=$2",[f.orgId,f.identities.manager.membershipId]));
  await expect(accept(third.transferId)).rejects.toMatchObject({cause:{message:"STALE_OFFER"}});
  const foreign=await scoped(other,"owner",tx=>readOwnershipOffers(tx,other.orgId));
  expect(foreign).toEqual([]);
  await scoped(f,"owner",tx=>commandOwnership(tx,{orgId:f.orgId,op:"cancel",transferId:third.transferId,intent:randomUUID()}));
  const fourth=await scoped(f,"owner",tx=>commandOwnership(tx,initiate(f,"manager")));
  await admin(async db=>{
    await db.query("UPDATE memberships SET role='owner',updated_at=now() WHERE org_id=$1 AND id=$2",[f.orgId,f.identities.contributor.membershipId]);
    await db.query("UPDATE memberships SET role='admin',updated_at=now() WHERE org_id=$1 AND id=$2",[f.orgId,f.identities.owner.membershipId]);
  });
  await expect(accept(fourth.transferId)).rejects.toMatchObject({cause:{message:"STALE_OFFER"}});
  await expect(scoped(other,"owner",tx=>commandOwnership(tx,{orgId:other.orgId,op:"accept",transferId:third.transferId,intent:randomUUID()}))).rejects.toMatchObject({cause:{code:"42501"}});
});

it("requires fresh MFA for the intended recipient and retains ownership until successful acceptance",async()=>{
  const f=await admin(db=>fixture(db));
  const offer=await scoped(f,"owner",tx=>commandOwnership(tx,initiate(f,"manager")));
  const input={op:"accept",orgId:f.orgId,transferId:offer.transferId,intent:randomUUID()} as const;
  await expect(scoped(f,"manager",tx=>commandOwnership(tx,input))).rejects.toMatchObject({cause:{message:"REAUTH_REQUIRED"}});
  await admin(async db=>{
    await enableMfa(db,f,"manager");
    await db.query("UPDATE auth_sessions SET created_at=now()-interval '11 minutes' WHERE id=$1",[f.identities.manager.sessionId]);
  });
  await expect(scoped(f,"manager",tx=>commandOwnership(tx,input))).rejects.toMatchObject({cause:{message:"REAUTH_REQUIRED"}});
  const current=await admin(db=>db.query("SELECT user_id FROM memberships WHERE org_id=$1 AND role='owner' AND status='enabled'",[f.orgId]));
  expect(current.rows).toEqual([{user_id:f.identities.owner.actorId}]);
});

it("rolls back a transfer if the initiating account loses current MFA eligibility",async()=>{
  const f=await admin(async db=>{
    const f=await fixture(db);
    await enableMfa(db,f,"manager");
    return f;
  });
  const offer=await scoped(f,"owner",tx=>commandOwnership(tx,initiate(f,"manager")));
  await admin(db=>db.query("UPDATE auth_users SET two_factor_enabled=false WHERE id=$1",[f.identities.owner.actorId]));
  await expect(scoped(f,"manager",tx=>commandOwnership(tx,{orgId:f.orgId,op:"accept",transferId:offer.transferId,intent:randomUUID()}))).rejects.toMatchObject({cause:{message:"STALE_OFFER"}});
  await admin(async db=>{
    expect((await db.query("SELECT role FROM memberships WHERE org_id=$1 AND id=$2",[f.orgId,f.identities.owner.membershipId])).rows).toEqual([{role:"owner"}]);
    expect((await db.query("SELECT role FROM memberships WHERE org_id=$1 AND id=$2",[f.orgId,f.identities.manager.membershipId])).rows).toEqual([{role:"manager"}]);
    expect((await db.query("SELECT status FROM ownership_transfers WHERE org_id=$1 AND id=$2",[f.orgId,offer.transferId])).rows).toEqual([{status:"pending"}]);
  });
});
