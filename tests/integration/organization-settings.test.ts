import { randomUUID } from "node:crypto";
import { loadEnvFile } from "node:process";
import { Client } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { sql } from "drizzle-orm";
import { expect, it } from "vitest";
import { createTenantFixture } from "../fixtures/database";
import { bindScope } from "../../src/server/db/scope";
import { readOrganizationSettings, updateOrganizationSettings } from "../../src/server/db/organization-settings";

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

it("guards settings writes, serializes retries, and preserves project and subscription terms", async () => {
  const [f, other] = await admin(async db => [await fixture(db), await fixture(db)]);
  const initial = await scoped(f,"owner",tx => readOrganizationSettings(tx,f.orgId));
  const input = { ...initial, orgId: f.orgId, name:"Renamed agency", timezone:"Europe/London", defaultCurrency:"INR" as const, intent:randomUUID() };
  const save = () => scoped(f,"owner",tx => updateOrganizationSettings(tx,input));
  const result = await Promise.all([save(),save()]);
  expect(result[0]).toEqual(result[1]);
  expect(result[0]).toMatchObject({name:"Renamed agency",timezone:"Europe/London",defaultCurrency:"INR"});
  expect(result[0].guard).not.toBe(initial.guard);
  await expect(scoped(f,"owner",tx => updateOrganizationSettings(tx,{...input,name:"Different"}))).rejects.toMatchObject({cause:{message:"IDEMPOTENCY_CONFLICT"}});
  await expect(scoped(f,"owner",tx => updateOrganizationSettings(tx,{...input,intent:randomUUID()}))).rejects.toMatchObject({cause:{message:"STALE_STATE"}});
  const current = await scoped(f,"owner",tx => readOrganizationSettings(tx,f.orgId));
  const otherSettings = await scoped(other,"owner",tx => readOrganizationSettings(tx,other.orgId));
  await expect(scoped(f,"owner",tx => updateOrganizationSettings(tx,{...current,orgId:f.orgId,slug:otherSettings.slug,intent:randomUUID()}))).rejects.toMatchObject({cause:{code:"23505"}});
  await expect(scoped(f,"manager",tx => updateOrganizationSettings(tx,{...current,orgId:f.orgId,intent:randomUUID()}))).rejects.toThrow();
  await expect(scoped(f,"owner",tx => updateOrganizationSettings(tx,{...otherSettings,orgId:other.orgId,intent:randomUUID()}))).rejects.toThrow();
  await expect(scoped(f,"owner",tx => readOrganizationSettings(tx,other.orgId))).rejects.toThrow();
  await admin(async db => {
    expect((await db.query("SELECT count(*)::int AS count FROM audit_events WHERE org_id=$1 AND action='organization.updated'",[f.orgId])).rows[0].count).toBe(1);
    expect((await db.query("SELECT count(*)::int AS count FROM idempotency_records WHERE org_id=$1 AND command='organization.update'",[f.orgId])).rows[0].count).toBe(1);
    expect((await db.query("SELECT currency_code FROM projects WHERE org_id=$1",[f.orgId])).rows.map(r=>r.currency_code)).toEqual(["USD","USD"]);
    expect((await db.query("SELECT status FROM subscriptions WHERE org_id=$1",[f.orgId])).rows).toEqual([{status:"trialing"}]);
  });
});

it("allows an MFA-verified admin, rejects missing MFA and restricted changes", async () => {
  const [f, expired] = await admin(async db => {
    const f = await fixture(db);
    const actor = f.identities.contributor;
    await db.query("UPDATE memberships SET role='admin' WHERE org_id=$1 AND id=$2",[f.orgId,actor.membershipId]);
    await db.query("UPDATE auth_users SET two_factor_enabled=true WHERE id=$1",[actor.actorId]);
    actor.sessionId = randomUUID();
    await db.query("INSERT INTO auth_sessions(id,user_id,token,expires_at) VALUES($1,$2,$3,now()+interval '1 day')",[actor.sessionId,actor.actorId,randomUUID()]);
    await db.query("INSERT INTO session_assurance(session_id,user_id,authenticated_at) VALUES($1,$2,now())",[actor.sessionId,actor.actorId]);
    return [f, await fixture(db,true)];
  });
  await expect(scoped(f,"contributor",tx => readOrganizationSettings(tx,f.orgId))).rejects.toThrow();
  await admin(db => db.query("UPDATE session_assurance SET mfa_verified_at=now() WHERE session_id=$1",[f.identities.contributor.sessionId]));
  const initial = await scoped(f,"contributor",tx => readOrganizationSettings(tx,f.orgId));
  expect(await scoped(f,"contributor",tx => updateOrganizationSettings(tx,{...initial,orgId:f.orgId,name:"Admin updated",intent:randomUUID()}))).toMatchObject({name:"Admin updated"});
  const old = await scoped(expired,"owner",tx => readOrganizationSettings(tx,expired.orgId));
  await expect(scoped(expired,"owner",tx => updateOrganizationSettings(tx,{...old,orgId:expired.orgId,name:"Blocked",intent:randomUUID()}))).rejects.toMatchObject({cause:{message:"SUBSCRIPTION_RESTRICTED"}});
  expect(await scoped(expired,"owner",tx => readOrganizationSettings(tx,expired.orgId))).toEqual(old);
  await scoped(f,"owner",async tx => {
    const { rows } = await tx.execute(sql`SELECT has_table_privilege(current_user,'public.organizations','UPDATE') AS direct_write,
      has_function_privilege('client_runtime','ordyn_private.organization_update(uuid,text,text,text,text,text,uuid)','EXECUTE') AS client_execute`);
    expect(rows[0]).toEqual({direct_write:false,client_execute:false});
  });
});
