import {randomUUID} from "node:crypto";
import {loadEnvFile} from "node:process";
import {Client} from "pg";
import {drizzle} from "drizzle-orm/node-postgres";
import {expect,it} from "vitest";
import {createTenantFixture} from "../fixtures/database";
import {readAccountPreferences,updateAccountPreferences} from "../../src/server/db/account-preferences";

loadEnvFile(".env.database.local");
function connection(role:string) {
  const url=new URL(process.env[`ORDYN_TEST_${role.toUpperCase()}_URL`]??"");
  if(url.host!=="127.0.0.1:55432"||url.pathname!=="/ordyn_test")throw Error("Dedicated test database required");
  return url.href;
}
async function admin<T>(work:(db:Client)=>Promise<T>){
  const db=new Client({connectionString:connection("migration_owner")});
  await db.connect();
  try{await db.query("BEGIN");await db.query("SET ROLE migration_owner");const result=await work(db);await db.query("COMMIT");return result;}
  catch(error){await db.query("ROLLBACK");throw error;}finally{await db.end();}
}
async function auth<T>(work:(db:Parameters<typeof readAccountPreferences>[0])=>Promise<T>){
  const db=new Client({connectionString:connection("auth_runtime")});
  await db.connect();
  try{return await work(drizzle(db));}finally{await db.end();}
}
async function fixture(){
  return admin(async db=>{
    const f=await createTenantFixture(db,"preferences");
    for(const identity of Object.values(f.identities)){
      await db.query("INSERT INTO ordyn_private.identity_events(actor,event,terms_version,privacy_version) VALUES($1,'terms.accepted','local-v1','local-v1')",[identity.actorId]);
    }
    return f;
  });
}

it("saves self preferences atomically, returns exact retries and preserves essential settings and tenant data",async()=>{
  const f=await fixture(),owner=f.identities.owner;
  const initial=await auth(db=>readAccountPreferences(db,owner.actorId,owner.sessionId));
  expect(initial).toMatchObject({displayName:"owner",theme:"system",optionalReviewReminderEmail:false,themeVersion:null});
  const input={displayName:"Updated Owner",theme:"dark" as const,optionalReviewReminderEmail:true,guard:initial.guard,intent:randomUUID()};
  const save=()=>auth(db=>updateAccountPreferences(db,owner.actorId,owner.sessionId,input));
  const results=await Promise.all([save(),save()]);
  expect(results[0]).toEqual(results[1]);
  expect(results[0]).toMatchObject({displayName:"Updated Owner",theme:"dark",optionalReviewReminderEmail:true});
  expect(results[0].guard).not.toBe(initial.guard);
  expect(results[0].themeVersion).toMatch(/^[a-f0-9]{64}$/);
  await expect(auth(db=>updateAccountPreferences(db,owner.actorId,owner.sessionId,{...input,displayName:"Other"}))).rejects.toMatchObject({cause:{message:"IDEMPOTENCY_CONFLICT"}});
  await expect(auth(db=>updateAccountPreferences(db,owner.actorId,owner.sessionId,{...input,intent:randomUUID()}))).rejects.toMatchObject({cause:{message:"STALE_STATE"}});
  expect(await auth(db=>readAccountPreferences(db,owner.actorId,owner.sessionId))).toEqual(results[0]);
  await admin(async db=>{
    expect((await db.query("SELECT account_state,notification_preferences FROM user_settings WHERE user_id=$1",[owner.actorId])).rows).toEqual([{account_state:"active",notification_preferences:{optionalReviewReminderEmail:true}}]);
    expect((await db.query("SELECT count(*)::int AS count FROM ordyn_private.identity_events WHERE actor=$1 AND event='account.preferences.updated'",[owner.actorId])).rows[0].count).toBe(1);
    expect((await db.query("SELECT role FROM memberships WHERE org_id=$1 AND user_id=$2",[f.orgId,owner.actorId])).rows).toEqual([{role:"owner"}]);
    expect((await db.query("SELECT count(*)::int AS count FROM project_client_access WHERE org_id=$1",[f.orgId])).rows[0].count).toBe(2);
  });
  const current=results[0];
  const next=await auth(db=>updateAccountPreferences(db,owner.actorId,owner.sessionId,{displayName:"Updated Again",theme:"system",optionalReviewReminderEmail:false,guard:current.guard,intent:randomUUID()}));
  expect(next).toMatchObject({theme:"system",optionalReviewReminderEmail:false});
  expect(await save()).toEqual(current);
  expect(await auth(db=>readAccountPreferences(db,owner.actorId,owner.sessionId))).toEqual(next);
});

it("rejects mismatched sessions, missing consent/MFA and disabled accounts; allows a client to update only self",async()=>{
  const f=await fixture(),owner=f.identities.owner,viewer=f.identities.reviewer;
  const initial=await auth(db=>readAccountPreferences(db,viewer.actorId,viewer.sessionId));
  const input={displayName:"Client reviewer",theme:"light" as const,optionalReviewReminderEmail:true,guard:initial.guard,intent:randomUUID()};
  await expect(auth(db=>updateAccountPreferences(db,owner.actorId,viewer.sessionId,input))).rejects.toMatchObject({cause:{code:"42501"}});
  expect(await auth(db=>updateAccountPreferences(db,viewer.actorId,viewer.sessionId,input))).toMatchObject({displayName:"Client reviewer",theme:"light"});
  await admin(db=>db.query("UPDATE session_assurance SET mfa_verified_at=NULL WHERE session_id=$1",[owner.sessionId]));
  await expect(auth(db=>readAccountPreferences(db,owner.actorId,owner.sessionId))).rejects.toThrow();
  await expect(auth(db=>updateAccountPreferences(db,owner.actorId,owner.sessionId,input))).rejects.toMatchObject({cause:{code:"42501"}});
  const manager=f.identities.manager;
  await admin(db=>db.query("DELETE FROM ordyn_private.identity_events WHERE actor=$1",[manager.actorId]));
  await expect(auth(db=>updateAccountPreferences(db,manager.actorId,manager.sessionId,input))).rejects.toMatchObject({cause:{code:"42501"}});
  await admin(db=>db.query("UPDATE user_settings SET account_state='disabled' WHERE user_id=$1",[viewer.actorId]));
  await expect(auth(db=>updateAccountPreferences(db,viewer.actorId,viewer.sessionId,input))).rejects.toMatchObject({cause:{code:"42501"}});
  const runtime=new Client({connectionString:connection("auth_runtime")});
  await runtime.connect();
  try {
    const {rows}=await runtime.query("SELECT has_table_privilege(current_user,'public.user_settings','UPDATE') AS direct_write,has_column_privilege(current_user,'ordyn_private.identity_events','metadata','INSERT') AS audit_write");
    expect(rows[0]).toEqual({direct_write:false,audit_write:false});
  }finally{await runtime.end();}
});
