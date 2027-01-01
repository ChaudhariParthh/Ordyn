import { randomBytes, randomUUID } from "node:crypto";
import { loadEnvFile } from "node:process";
import { Client } from "pg";
import { expect, it } from "vitest";
import { createTenantFixture } from "../fixtures/database";

loadEnvFile(".env.database.local");
type Fixture = Awaited<ReturnType<typeof createTenantFixture>>;

function connection(role: string) {
  const url = new URL(process.env[`ORDYN_TEST_${role.toUpperCase()}_URL`] ?? "");
  if (url.host !== "127.0.0.1:55432" || url.pathname !== "/ordyn_test")
    throw Error("Dedicated local test database required");
  return url.href;
}
async function transaction<T>(work: (db: Client) => Promise<T>) {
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
  } finally {
    await db.end();
  }
}
async function trialFixture(db: Client, expired = false) {
  const f = await createTenantFixture(db, "quota");
  const subscription = randomUUID(), term = randomUUID();
  const start = new Date(Date.now() - (expired ? 15 : 1) * 86400000);
  const end = new Date(start.getTime() + 14 * 86400000);
  await db.query("INSERT INTO subscriptions(org_id,id,status,trial_started_at,trial_ends_at,current_term_id) VALUES($1,$2,'trialing',$3,$4,$5)", [
    f.orgId, subscription, start, end, term,
  ]);
  await db.query(`INSERT INTO subscription_terms(org_id,id,subscription_id,plan_version_id,mode,period_start,period_end,effective_at)
    SELECT $1,$2,$3,id,'trial',$4,$5,$4 FROM plan_versions WHERE plan_code='growth' ORDER BY revision DESC LIMIT 1`, [
    f.orgId, term, subscription, start, end,
  ]);
  return f;
}
async function lock(db: Client, f: Fixture) {
  await db.query("SELECT ordyn_private.quota_lock($1)", [f.orgId]);
}
async function reserve(db: Client, f: Fixture, kind: string, target: string, amount: string, key: string, expires: Date | null, project: string | null = null) {
  const { rows } = await db.query("SELECT * FROM ordyn_private.quota_reserve($1,$2,$3,$4,$5,$6,$7)", [
    f.orgId, kind, target, project, amount, key, expires,
  ]);
  return rows[0] as { id: string; state: string; counter_id: string };
}
async function finalize(db: Client, f: Fixture, id: string, state: "committed" | "released") {
  const { rows } = await db.query("SELECT * FROM ordyn_private.quota_finalize($1,$2,$3)", [f.orgId, id, state]);
  return rows[0].state;
}
async function usage(db: Client, f: Fixture, metric: string) {
  await db.query("SELECT ordyn_private.quota_assert($1,$2,false)", [f.orgId, metric]);
  return (await db.query("SELECT committed,reserved FROM usage_counters WHERE org_id=$1 AND metric=$2", [f.orgId, metric])).rows[0];
}
async function invite(db: Client, f: Fixture, expires = new Date(Date.now() + 3600000)) {
  const id = randomUUID(), digest = randomBytes(32), email = id + "@example.invalid";
  await db.query("INSERT INTO invitations(org_id,id,kind,email,agency_role,token_digest,expires_at,status,created_by) VALUES($1,$2,'agency',$3,'manager',$4,$5,'pending',$6)", [
    f.orgId, id, email, digest, expires, f.identities.owner.actorId,
  ]);
  return { id, digest, email, expires };
}
async function allocateProject(db: Client, f: Fixture, id = randomUUID()) {
  await db.query("INSERT INTO projects(org_id,id,client_id,title,manager_membership_id,currency_code,currency_exponent,status,created_by) VALUES($1,$2,$3,'Quota fixture',$4,'USD',2,'draft',$5)", [
    f.orgId, id, f.clientId, f.identities.owner.membershipId, f.identities.owner.actorId,
  ]);
  return id;
}
function winner<T>(results: PromiseSettledResult<T>[]) {
  const accepted = results.filter((result): result is PromiseFulfilledResult<T> => result.status === "fulfilled");
  const errors = results.filter(result => result.status === "rejected");
  expect(errors.map(result => (result as PromiseRejectedResult).reason.message)).toEqual(["QUOTA_EXCEEDED"]);
  expect(accepted).toHaveLength(1);
  return accepted[0].value;
}

it("serializes the last agency seat, converts the invitation once, and excludes clients", async () => {
  const f = await transaction(async db => {
    const fixture = await trialFixture(db);
    for (let n = 0; n < 6; n++) await invite(db, fixture);
    expect(await usage(db, fixture, "agency_seats")).toEqual({ committed: "3", reserved: "6" });
    return fixture;
  });
  const compete = () => transaction(async db => {
    await lock(db, f);
    const target = await invite(db, f);
    const key = randomUUID();
    const reservation = await reserve(db, f, "agency_invite", target.id, "1", key, target.expires);
    return { target, key, reservation };
  });
  const { target, key, reservation } = winner(await Promise.allSettled([compete(), compete()]));
  const actor = randomUUID(), session = randomUUID();
  await transaction(async db => {
    expect(await usage(db, f, "agency_seats")).toEqual({ committed: "3", reserved: "7" });
    expect((await reserve(db, f, "agency_invite", target.id, "1", key, target.expires)).id).toBe(reservation.id);
    await db.query("INSERT INTO auth_users(id,name,email,email_verified) VALUES($1,'Quota guest',$2,true)", [actor, target.email]);
    await db.query("INSERT INTO auth_sessions(id,user_id,token,expires_at) VALUES($1,$2,$3,now()+interval '1 day')", [session, actor, randomUUID()]);
  });
  await expect(transaction(db => reserve(db, f, "agency_invite", randomUUID(), "1", key, target.expires))).rejects.toThrow("IDEMPOTENCY_CONFLICT");
  const auth = new Client({ connectionString: connection("auth_runtime") });
  await auth.connect();
  try {
    const redeem = () => auth.query("SELECT * FROM ordyn_private.redeem($1,$2,$3)", [actor, session, target.digest]);
    expect((await redeem()).rows).toEqual([{ org: f.orgId, portal: "agency" }]);
    expect((await redeem()).rows).toEqual([{ org: f.orgId, portal: "agency" }]);
    await expect(auth.query("SELECT ordyn_private.quota_assert($1,'agency_seats')", [f.orgId])).rejects.toMatchObject({ code: "42501" });
    await expect(auth.query("SELECT * FROM ordyn_private.redeem_identity_internal($1,$2,$3)", [actor, session, target.digest])).rejects.toMatchObject({ code: "42501" });
  } finally { await auth.end(); }
  await transaction(async db => {
    expect(await usage(db, f, "agency_seats")).toEqual({ committed: "4", reserved: "6" });
    expect((await db.query("SELECT state FROM usage_reservations WHERE org_id=$1 AND id=$2", [f.orgId, reservation.id])).rows[0].state).toBe("committed");
    expect((await db.query("SELECT count(*)::int AS count FROM project_client_access WHERE org_id=$1", [f.orgId])).rows[0].count).toBe(2);
  });
});

it("rolls back competing project creation and restores capacity when a project closes", async () => {
  const f = await transaction(async db => {
    const fixture = await trialFixture(db);
    for (let n = 0; n < 47; n++) await allocateProject(db, fixture);
    return fixture;
  });
  const compete = () => transaction(async db => {
    await lock(db, f);
    const target = await allocateProject(db, f);
    const key = randomUUID();
    const reservation = await reserve(db, f, "project", target, "1", key, null);
    expect(await finalize(db, f, reservation.id, "committed")).toBe("committed");
    expect(await finalize(db, f, reservation.id, "committed")).toBe("committed");
    return { target, key, reservation };
  });
  const result = winner(await Promise.allSettled([compete(), compete()]));
  await transaction(async db => {
    expect(await usage(db, f, "active_projects")).toEqual({ committed: "50", reserved: "0" });
    expect(await reserve(db, f, "project", result.target, "1", result.key, null)).toMatchObject({ id: result.reservation.id, state: "committed" });
    expect((await db.query("SELECT count(*)::int AS count FROM projects WHERE org_id=$1", [f.orgId])).rows[0].count).toBe(50);
    await db.query("UPDATE projects SET status='completed' WHERE org_id=$1 AND id=$2", [f.orgId, result.target]);
    expect(await usage(db, f, "active_projects")).toEqual({ committed: "49", reserved: "0" });
  });
});

it("reserves exact retained bytes concurrently and releases only verified deleted storage", async () => {
  const f = await transaction(async db => {
    const fixture = await trialFixture(db);
    // Metadata-only historical capacity fixture, with every asset below 25 MB.
    await db.query(`INSERT INTO attachments(org_id,id,purpose,provider,bucket,object_key,original_filename,declared_bytes,state,visibility,created_by)
      SELECT $1,gen_random_uuid(),'organization_logo','local','quota-test',gen_random_uuid()::text,'fixture.dat',24999995,'quarantined','internal',$2
      FROM generate_series(1,2000)`, [fixture.orgId, fixture.identities.owner.actorId]);
    return fixture;
  });
  const compete = () => transaction(async db => {
    await lock(db, f);
    const target = randomUUID(), expires = new Date(Date.now() + 3600000);
    await db.query("INSERT INTO attachments(org_id,id,purpose,provider,bucket,object_key,original_filename,declared_bytes,state,visibility,reserved_until,created_by) VALUES($1,$2,'organization_logo','local','quota-test',$2::uuid::text,'fixture.dat',10000,'reserved','internal',$3,$4)", [
      f.orgId, target, expires, f.identities.owner.actorId,
    ]);
    const key = randomUUID();
    return { target, key, expires, reservation: await reserve(db, f, "upload", target, "10000", key, expires) };
  });
  const { target, key, expires, reservation } = winner(await Promise.allSettled([compete(), compete()]));
  await expect(transaction(db => finalize(db, f, reservation.id, "released"))).rejects.toThrow("INVALID_QUOTA_RESERVATION");
  await transaction(async db => {
    expect(await usage(db, f, "storage_bytes")).toEqual({ committed: "49999990000", reserved: "10000" });
    expect(await reserve(db, f, "upload", target, "10000", key, expires)).toMatchObject({ id: reservation.id, state: "reserved" });
    await db.query("UPDATE attachments SET state='failed',storage_deleted_at=now() WHERE org_id=$1 AND id=$2", [f.orgId, target]);
    expect(await finalize(db, f, reservation.id, "released")).toBe("released");
    expect(await finalize(db, f, reservation.id, "released")).toBe("released");
    expect(await usage(db, f, "storage_bytes")).toEqual({ committed: "49999990000", reserved: "0" });
  });
});

it("races the final AI allowance, releases a failure and commits a successful fixture once", async () => {
  const { f, scope, request } = await transaction(async db => {
    const f = await trialFixture(db);
    const scope = randomUUID(), request = randomUUID(), actor = f.identities.owner.actorId;
    await db.query("INSERT INTO scope_versions(org_id,project_id,id,version_no,status,summary,inclusions,exclusions,dependencies,total_net,currency_code,currency_exponent,canonical_version,created_by) VALUES($1,$2,$3,1,'draft','Fixture','','','',0,'USD',2,1,$4)", [f.orgId,f.projectId,scope,actor]);
    await db.query("INSERT INTO change_requests(org_id,project_id,id,origin,description,status,created_by) VALUES($1,$2,$3,'standalone','Fixture','open',$4)", [f.orgId,f.projectId,request,actor]);
    await db.query(`INSERT INTO ai_assessments(org_id,project_id,id,request_id,scope_version_id,allowance_epoch,provider,model_version,state,input_digest,classification,rationale,evidence,completed_at,created_by)
      SELECT $1,$2,gen_random_uuid(),$3,$4,0,'fixture','test','succeeded',$5,'likely_in_scope','Fixture','[]',clock_timestamp(),$6 FROM generate_series(1,249)`, [
      f.orgId,f.projectId,request,scope,Buffer.alloc(32),actor,
    ]);
    return { f, scope, request };
  });
  const compete = () => transaction(async db => {
    await lock(db, f);
    const target = randomUUID(), expires = new Date(Date.now()+3600000);
    await db.query("INSERT INTO ai_assessments(org_id,project_id,id,request_id,scope_version_id,allowance_epoch,provider,model_version,state,input_digest,created_by) VALUES($1,$2,$3,$4,$5,0,'fixture','test','pending',$6,$7)", [
      f.orgId,f.projectId,target,request,scope,Buffer.alloc(32),f.identities.owner.actorId,
    ]);
    const key = randomUUID();
    return { target, key, expires, reservation: await reserve(db, f, "ai", target, "1", key, expires, f.projectId) };
  });
  const failed = winner(await Promise.allSettled([compete(), compete()]));
  await transaction(async db => {
    expect(await usage(db, f, "ai_successes")).toEqual({ committed: "249", reserved: "1" });
    await db.query("UPDATE ai_assessments SET state='failed',completed_at=now() WHERE org_id=$1 AND project_id=$2 AND id=$3", [f.orgId,f.projectId,failed.target]);
    await finalize(db, f, failed.reservation.id, "released");
    expect(await usage(db, f, "ai_successes")).toEqual({ committed: "249", reserved: "0" });
  });
  const success = await compete();
  await transaction(async db => {
    expect(await reserve(db, f, "ai", success.target, "1", success.key, success.expires, f.projectId)).toMatchObject({ id: success.reservation.id, state: "reserved" });
    await db.query("UPDATE ai_assessments SET state='succeeded',classification='likely_in_scope',rationale='Fixture',evidence='[]',completed_at=now() WHERE org_id=$1 AND project_id=$2 AND id=$3", [f.orgId,f.projectId,success.target]);
    expect(await finalize(db, f, success.reservation.id, "committed")).toBe("committed");
    expect(await finalize(db, f, success.reservation.id, "committed")).toBe("committed");
    expect(await usage(db, f, "ai_successes")).toEqual({ committed: "250", reserved: "0" });
  });
});

it("expires unaccepted seat reservations, fails closed on expired terms, and rejects foreign targets", async () => {
  const { f, expired, missing, target } = await transaction(async db => {
    const f = await trialFixture(db), expired = await trialFixture(db,true);
    const missing = await createTenantFixture(db,"no-plan");
    const target = await invite(db, f, new Date(Date.now()-1000));
    const counter = (await db.query("SELECT ordyn_private.quota_assert($1,'agency_seats',false) AS id",[f.orgId])).rows[0].id;
    // Simulate an already persisted reservation whose deadline passed.
    await db.query("INSERT INTO usage_reservations(org_id,id,counter_id,kind,invite_id,amount,state,expires_at,operation_key) VALUES($1,$2,$3,'agency_invite',$4,1,'reserved',$5,$6)", [
      f.orgId,randomUUID(),counter,target.id,target.expires,randomUUID(),
    ]);
    expect(await usage(db, f, "agency_seats")).toEqual({ committed: "3", reserved: "0" });
    expect((await db.query("SELECT state FROM usage_reservations WHERE org_id=$1 AND invite_id=$2",[f.orgId,target.id])).rows[0].state).toBe("expired");
    return { f, expired, missing, target };
  });
  await expect(transaction(db => reserve(db, f, "project", expired.projectId, "1", randomUUID(), null))).rejects.toThrow("INVALID_QUOTA_RESERVATION");
  await expect(transaction(db => reserve(db, expired, "project", expired.projectId, "1", randomUUID(), null))).rejects.toThrow("SUBSCRIPTION_RESTRICTED");
  await expect(transaction(db => reserve(db, missing, "project", missing.projectId, "1", randomUUID(), null))).rejects.toThrow("QUOTA_UNAVAILABLE");
  await expect(transaction(db => reserve(db, f, "agency_invite", target.id, "1", randomUUID(), target.expires))).rejects.toThrow("INVALID_QUOTA_RESERVATION");
  await transaction(async db => {
    await db.query("UPDATE subscriptions SET status='active' WHERE org_id=$1", [f.orgId]);
  });
  await expect(transaction(db => reserve(db, f, "project", f.projectId, "1", randomUUID(), null))).rejects.toThrow("SUBSCRIPTION_RESTRICTED");
  const runtime = new Client({ connectionString: connection("business_runtime") });
  await runtime.connect();
  try {
    await expect(runtime.query("SELECT ordyn_private.quota_assert($1,'agency_seats')",[f.orgId])).rejects.toMatchObject({ code:"42501" });
    const directWrites = await runtime.query(`SELECT role_name,table_name
      FROM unnest(ARRAY['business_runtime','auth_runtime','client_runtime']) AS role_name
      CROSS JOIN unnest(ARRAY['memberships','invitations','projects','attachments','ai_assessments','usage_counters','usage_reservations']) AS table_name
      WHERE has_table_privilege(role_name,'public.' || table_name,'INSERT')
        OR has_table_privilege(role_name,'public.' || table_name,'UPDATE')
        OR has_table_privilege(role_name,'public.' || table_name,'DELETE')`);
    expect(directWrites.rows).toEqual([]);
  } finally { await runtime.end(); }
});

it("rolls back a legacy agency invitation redemption over the plan limit", async () => {
  const { f, target, actor, session } = await transaction(async db => {
    const f = await trialFixture(db);
    for (let n=0; n<7; n++) await invite(db,f);
    const target = await invite(db,f), actor = randomUUID(), session = randomUUID();
    await db.query("INSERT INTO auth_users(id,name,email,email_verified) VALUES($1,'Quota guest',$2,true)", [actor,target.email]);
    await db.query("INSERT INTO auth_sessions(id,user_id,token,expires_at) VALUES($1,$2,$3,now()+interval '1 day')", [session,actor,randomUUID()]);
    return { f,target,actor,session };
  });
  const auth = new Client({ connectionString: connection("auth_runtime") });
  await auth.connect();
  try {
    await expect(auth.query("SELECT * FROM ordyn_private.redeem($1,$2,$3)",[actor,session,target.digest]))
      .rejects.toMatchObject({message:"QUOTA_EXCEEDED",code:"P0001"});
  } finally { await auth.end(); }
  await transaction(async db => {
    expect((await db.query("SELECT status FROM invitations WHERE org_id=$1 AND id=$2",[f.orgId,target.id])).rows[0].status).toBe("pending");
    expect((await db.query("SELECT count(*)::int AS count FROM memberships WHERE org_id=$1 AND user_id=$2",[f.orgId,actor])).rows[0].count).toBe(0);
    expect(await usage(db,f,"agency_seats")).toEqual({committed:"3",reserved:"8"});
  });
});

it("blocks additional capacity after a confirmed lower plan, preserves existing resources and permits reduction", async () => {
  const f = await transaction(async db => {
    const fixture = await trialFixture(db);
    for (let n = 0; n < 9; n++) await allocateProject(db, fixture);
    const term = randomUUID();
    await db.query(`INSERT INTO subscription_terms(org_id,id,subscription_id,plan_version_id,price_id,mode,period_start,period_end,effective_at,supersedes_term_id)
      SELECT s.org_id,$2,s.id,v.id,p.id,'paid',now(),now()+interval '30 days',now(),s.current_term_id
      FROM subscriptions s JOIN plan_versions v ON v.plan_code='starter'
      JOIN plan_prices p ON p.plan_version_id=v.id AND p.region='international'
      WHERE s.org_id=$1 ORDER BY v.revision DESC,p.price_revision DESC LIMIT 1`, [fixture.orgId, term]);
    await db.query("UPDATE subscriptions SET status='active',current_term_id=$2 WHERE org_id=$1", [fixture.orgId, term]);
    expect(await usage(db, fixture, "active_projects")).toEqual({ committed: "11", reserved: "0" });
    return fixture;
  });
  const create = () => transaction(async db => {
    await lock(db, f);
    const target = await allocateProject(db, f);
    const reservation = await reserve(db, f, "project", target, "1", randomUUID(), null);
    await finalize(db, f, reservation.id, "committed");
  });
  await expect(create()).rejects.toThrow("QUOTA_EXCEEDED");
  await transaction(async db => {
    expect(await usage(db, f, "active_projects")).toEqual({ committed: "11", reserved: "0" });
    await db.query("UPDATE projects SET status='completed' WHERE org_id=$1 AND id IN (SELECT id FROM projects WHERE org_id=$1 AND id<>$2 ORDER BY id LIMIT 2)", [f.orgId, f.projectId]);
    expect(await usage(db, f, "active_projects")).toEqual({ committed: "9", reserved: "0" });
    expect((await db.query("SELECT count(*)::int AS count FROM projects WHERE org_id=$1", [f.orgId])).rows[0].count).toBe(11);
  });
  await create();
  await transaction(async db => {
    expect(await usage(db, f, "active_projects")).toEqual({ committed: "10", reserved: "0" });
  });
});
