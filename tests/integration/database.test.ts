import { randomUUID } from "node:crypto";
import { loadEnvFile } from "node:process";
import { Client, Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { sql, getTableColumns } from "drizzle-orm";
import { getAuthTables } from "better-auth/db";
import { twoFactor } from "better-auth/plugins";
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import * as schema from "../../src/server/db/schema";
import { bindScope } from "../../src/server/db/scope";
import { authTableMap } from "../../src/server/db/auth-schema";
import { createTenantFixture } from "../fixtures/database";
import { readAgencyEntitlements, readPublishedCatalog } from "../../src/server/db/entitlements";

loadEnvFile(".env.database.local");
const connection = (role: string) => {
  const value = process.env[`ORDYN_TEST_${role.toUpperCase()}_URL`];
  const url = new URL(value ?? "");
  if (url.hostname!=="127.0.0.1" || url.port!=="55432" || url.pathname!=="/ordyn_test") throw new Error("Dedicated local test database required");
  return url.href;
};
const migrator = new Client({ connectionString: connection("migration_owner") });
const businessPool = new Pool({ connectionString: connection("business_runtime"), max: 1 });
const clientPool = new Pool({ connectionString: connection("client_runtime"), max: 1 });
const business = drizzle(businessPool, { schema });
const clientDb = drizzle(clientPool, { schema });
type Fixture = Awaited<ReturnType<typeof createTenantFixture>>;
let a: Fixture;
let b: Fixture;
const hash = Buffer.alloc(32,7);

function identity(fixture: Fixture, role: keyof Fixture["identities"], portal: "agency"|"client" = "agency", projectId?: string) {
  return { orgId: fixture.orgId, actorId: fixture.identities[role].actorId, sessionId: fixture.identities[role].sessionId, portal, projectId };
}
async function inMigration<T>(run: (db: Client) => Promise<T>) {
  await migrator.query("BEGIN");
  try {
    const value = await run(migrator);
    await migrator.query("COMMIT");
    return value;
  } catch (error) {
    await migrator.query("ROLLBACK");
    throw error;
  }
}
async function expectRejected(run: (db: Client) => Promise<unknown>, code: string) {
  await expect(inMigration(run)).rejects.toMatchObject({ code });
}

beforeAll(async () => {
  await migrator.connect();
  await migrator.query("SET ROLE migration_owner");
  [a,b] = await inMigration(async (db) => [await createTenantFixture(db,"test-a"),await createTenantFixture(db,"test-b")]);
}, 60_000);
afterAll(async () => {
  await Promise.all([migrator.end(),businessPool.end(),clientPool.end()]);
});

describe("applied schema and authentication contract", () => {
  it("matches all pinned Better Auth core and TOTP library fields", () => {
    const expected = getAuthTables({ plugins:[twoFactor()] });
    for (const [model,table] of Object.entries(authTableMap)) {
      const columns = getTableColumns(table);
      for (const field of Object.keys(expected[model].fields)) expect(columns).toHaveProperty(field);
    }
    expect(Object.keys(authTableMap.twoFactor)).toEqual(expect.arrayContaining(["verified","failedVerificationCount","lockedUntil"]));
  });
  it("rejects a duplicate Google provider identity across users", async () => {
    const subject = randomUUID();
    await inMigration(async db => {
      await db.query(
        "INSERT INTO auth_accounts(id,user_id,provider_id,account_id) VALUES($1,$2,'google',$3)",
        [randomUUID(), a.identities.owner.actorId, subject],
      );
    });
    await expectRejected(db => db.query(
      "INSERT INTO auth_accounts(id,user_id,provider_id,account_id) VALUES($1,$2,'google',$3)",
      [randomUUID(), b.identities.owner.actorId, subject],
    ), "23505");
  });
  it("has reviewed migrations, all tenant tables forced RLS and exact catalog values", async () => {
    const expectedMigrations = readMigrationFiles({ migrationsFolder: "drizzle" });
    const migrations = await migrator.query("SELECT hash, created_at::text FROM drizzle.__drizzle_migrations ORDER BY created_at");
    expect(migrations.rows).toEqual(expectedMigrations.map(migration => ({
      hash: migration.hash,
      created_at: String(migration.folderMillis),
    })));
    const catalog = await migrator.query("SELECT count(*)::int AS count FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r'");
    expect(catalog.rows[0].count).toBe(62);
    const unprotected = await migrator.query(`
      SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relkind='r' AND (c.relname='organizations' OR EXISTS(
      SELECT 1 FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attname='org_id' AND NOT a.attisdropped))
      AND NOT(c.relrowsecurity AND c.relforcerowsecurity)`);
    expect(unprotected.rows).toEqual([]);
    const price = await migrator.query("SELECT amount_minor,storage_bytes_limit FROM published_prices WHERE plan_code='growth' AND currency_code='INR'");
    expect(price.rows[0]).toEqual({ amount_minor:"249900",storage_bytes_limit:"50000000000" });
    const plan = await migrator.query("EXPLAIN (FORMAT JSON) SELECT * FROM projects WHERE org_id=$1 AND status='active' ORDER BY created_at DESC,id LIMIT 10",[a.orgId]);
    expect(plan.rows[0]["QUERY PLAN"][0].Plan).toBeDefined();
  });
});

describe("runtime role isolation", () => {
  it("exposes only published catalog metadata to restricted roles", async () => {
    const expected = await migrator.query(`
      SELECT v.id AS plan_version_id,p.id AS price_id,p.price_revision,p.effective_from,
        v.plan_code,p.region,p.currency_code,p.currency_exponent,p.amount_minor,p.period,
        v.active_seat_limit,v.active_project_limit,v.storage_bytes_limit,v.monthly_ai_limit
      FROM plan_prices p JOIN plan_versions v ON v.id=p.plan_version_id
      WHERE v.available_from<=statement_timestamp() AND (v.retired_at IS NULL OR v.retired_at>statement_timestamp())
        AND p.effective_from<=statement_timestamp() AND (p.effective_until IS NULL OR p.effective_until>statement_timestamp())
      ORDER BY v.plan_code,p.region`);
    expect(expected.rows).toHaveLength(6);
    for (const region of ["india", "international"] as const) {
      const catalog = await readPublishedCatalog(business, region);
      expect(catalog.map(plan => [plan.planCode, plan.monthlyPrice, plan.currency, plan.limits.agencySeats])).toEqual(
        region === "india"
          ? [["starter","99900","INR",3],["growth","249900","INR",10],["scale","499900","INR",25]]
          : [["starter","1900","USD",3],["growth","4900","USD",10],["scale","9900","USD",25]]
      );
    }
    for (const pool of [businessPool,clientPool]) {
      expect((await pool.query("SELECT * FROM published_prices ORDER BY plan_code,region")).rows).toEqual(expected.rows);
    }
    const authClient = new Client({ connectionString: connection("auth_runtime") });
    await authClient.connect();
    try {
      expect((await authClient.query("SELECT * FROM published_prices ORDER BY plan_code,region")).rows).toEqual(expected.rows);
      await expect(authClient.query("SELECT * FROM plan_prices")).rejects.toMatchObject({code:"42501"});
      await expect(authClient.query("SELECT * FROM ordyn_private.agency_entitlement_summary($1)",[a.orgId])).rejects.toMatchObject({code:"42501"});
    } finally {
      await authClient.end();
    }
  });
  it("allows scoped agency entitlement summaries without exposing owner billing records", async () => {
    const subscriptionId=randomUUID(), termId=randomUUID();
    await inMigration(async db => {
      const plan=await db.query("SELECT id FROM plan_versions WHERE plan_code='growth' ORDER BY revision DESC LIMIT 1");
      await db.query("INSERT INTO subscriptions(org_id,id,status,trial_started_at,trial_ends_at,current_term_id) VALUES($1,$2,'trialing',now(),now()+interval '14 days',$3)",[a.orgId,subscriptionId,termId]);
      await db.query("INSERT INTO subscription_terms(org_id,id,subscription_id,plan_version_id,mode,period_start,period_end,effective_at) VALUES($1,$2,$3,$4,'trial',now(),now()+interval '14 days',now())",[a.orgId,termId,subscriptionId,plan.rows[0].id]);
      await db.query("INSERT INTO usage_counters(org_id,id,metric,committed,reserved) VALUES($1,$2,'agency_seats',3,1)",[a.orgId,randomUUID()]);
    });
    const query=sql`SELECT * FROM ordyn_private.agency_entitlement_summary(${a.orgId}::uuid)`;
    expect((await business.execute(query)).rows).toEqual([]);
    await expect(readAgencyEntitlements(business,a.orgId,"india")).rejects.toThrow("Scope unavailable");
    await business.transaction(async tx => {
      await bindScope(tx,identity(a,"manager"));
      const result=await tx.execute(query);
      expect(result.rows).toHaveLength(1);
      expect(result.rows[0]).toMatchObject({plan_code:"growth",status:"trialing",mode:"trial",active_seat_limit:10,active_project_limit:50,storage_bytes_limit:"50000000000",monthly_ai_limit:250,usage:[{metric:"agency_seats",committed:"3",reserved:"1"}]});
      expect(result.rows[0]).not.toHaveProperty("provider_customer_ref");
      const entitlement = await readAgencyEntitlements(tx,a.orgId,"india");
      expect(entitlement).toMatchObject({
        state:"trialing", planCode:"growth", clientCollaboratorsIncluded:true,
        catalogPrice:{monthlyPrice:"249900",currency:"INR"},
        limits:{agencySeats:10,activeProjects:50,storageBytes:"50000000000",monthlyAi:250},
        usage:[{metric:"agency_seats",committed:"3",reserved:"1",remaining:"6"}],
        features:{newWorkEligible:true,aiEnabled:false},
      });
      expect((await tx.execute(sql`SELECT * FROM subscriptions WHERE org_id=${a.orgId}::uuid`)).rows).toEqual([]);
      expect((await tx.execute(sql`SELECT * FROM subscription_terms WHERE org_id=${a.orgId}::uuid`)).rows).toEqual([]);
      expect((await tx.execute(sql`SELECT * FROM usage_counters WHERE org_id=${a.orgId}::uuid`)).rows).toEqual([]);
    });
    await business.transaction(async tx => {
      await bindScope(tx,identity(a,"owner"));
      expect((await tx.execute(sql`SELECT id FROM subscriptions WHERE org_id=${a.orgId}::uuid`)).rows).toEqual([{id:subscriptionId}]);
      expect((await tx.execute(query)).rows).toHaveLength(1);
    });
    await business.transaction(async tx => {
      await bindScope(tx,identity(b,"owner"));
      expect((await tx.execute(query)).rows).toEqual([]);
      await expect(readAgencyEntitlements(tx,a.orgId,"india")).rejects.toThrow("Scope unavailable");
      expect(await readAgencyEntitlements(tx,b.orgId,"international")).toMatchObject({state:"unavailable",access:{canRead:true,canExport:true}});
    });
    await clientDb.transaction(async tx => {
      await bindScope(tx,identity(a,"reviewer","client",a.projectId));
      await expect(readAgencyEntitlements(tx,a.orgId,"india")).rejects.toMatchObject({cause:{code:"42501"}});
    });
    await expect(clientPool.query("SELECT * FROM ordyn_private.agency_entitlement_summary($1)",[a.orgId])).rejects.toMatchObject({code:"42501"});
  });
  it("denies missing context and verifies the actual login has no bypass or owner privilege", async () => {
    const result = await businessPool.query("SELECT current_user,rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user");
    expect(result.rows[0]).toMatchObject({current_user:"ordyn_test_business_runtime",rolsuper:false,rolbypassrls:false});
    expect((await businessPool.query("SELECT id FROM projects")).rows).toEqual([]);
    await expect(businessPool.query("SELECT token FROM auth_sessions")).rejects.toMatchObject({code:"42501"});
    await expect(businessPool.query("TRUNCATE projects")).rejects.toMatchObject({code:"42501"});
  });
  it("reuses pooled connections without leaking tenant or project context", async () => {
    const read = async (fixture: Fixture, role: "owner"|"manager", project?: string) => business.transaction(async (tx) => {
      await bindScope(tx,identity(fixture,role,"agency",project));
      return tx.select({id:schema.projects.id,orgId:schema.projects.orgId}).from(schema.projects);
    });
    expect(await read(a,"owner")).toHaveLength(2);
    expect(await read(a,"manager")).toEqual([{id:a.projectId,orgId:a.orgId}]);
    expect(await read(b,"owner",b.projectId)).toEqual([{id:b.projectId,orgId:b.orgId}]);
    expect((await businessPool.query("SELECT id FROM projects")).rows).toEqual([]);
    await expect(read(a,"manager",a.unassignedProjectId)).rejects.toThrow("Scope unavailable");
    await expect(business.transaction(async (tx) => {
      await bindScope(tx,{...identity(a,"owner"),orgId:b.orgId});
    })).rejects.toThrow("Scope unavailable");
    expect((await businessPool.query("SELECT id FROM projects")).rows).toEqual([]);
  });
  it("requires verified administrator MFA and rejects revoked assignments", async () => {
    await migrator.query("UPDATE session_assurance SET mfa_verified_at=NULL WHERE session_id=$1",[a.identities.owner.sessionId]);
    try {
      await expect(business.transaction((tx)=>bindScope(tx,identity(a,"owner")))).rejects.toThrow("Scope unavailable");
    } finally {
      await migrator.query("UPDATE session_assurance SET mfa_verified_at=now() WHERE session_id=$1",[a.identities.owner.sessionId]);
    }
    await migrator.query("UPDATE project_agency_access SET revoked_at=now() WHERE org_id=$1 AND membership_id=$2",[a.orgId,a.identities.manager.membershipId]);
    try {
      await expect(business.transaction((tx)=>bindScope(tx,identity(a,"manager","agency",a.projectId)))).rejects.toThrow("Scope unavailable");
    } finally {
      await migrator.query("UPDATE project_agency_access SET revoked_at=NULL WHERE org_id=$1 AND membership_id=$2",[a.orgId,a.identities.manager.membershipId]);
    }
  });
  it("client role can read only the assigned projection, never base tables or internal fields", async () => {
    await clientDb.transaction(async (tx) => {
      await bindScope(tx,identity(a,"reviewer","client"));
      const result = await tx.select().from(schema.clientProjects);
      expect(result.map(({id})=>id)).toEqual([a.projectId]);
    });
    expect((await clientPool.query("SELECT * FROM client_projects")).rows).toEqual([]);
    for (const table of ["projects","feedback","financial_events","auth_users","ai_assessments","attachments","subscriptions"]) {
      await expect(clientPool.query(`SELECT * FROM ${table}`)).rejects.toMatchObject({code:"42501"});
    }
    await expect(clientDb.transaction((tx)=>bindScope(tx,identity(a,"reviewer","client",a.unassignedProjectId)))).rejects.toThrow("Scope unavailable");
    await expect(clientDb.transaction((tx)=>bindScope(tx,identity(a,"owner","client",a.projectId)))).rejects.toThrow("Scope unavailable");
  });
  it("rejects cross-tenant and same-tenant cross-project references and writes", async () => {
    await expectRejected(db=>db.query("INSERT INTO projects(org_id,id,client_id,title,manager_membership_id,currency_code,currency_exponent,status,created_by) VALUES($1,$2,$3,'Invalid',$4,'USD',2,'draft',$5)",
      [a.orgId,randomUUID(),b.clientId,a.identities.owner.membershipId,a.identities.owner.actorId]),"23503");
    await expect(business.transaction(async (tx) => {
      await bindScope(tx,identity(a,"manager","agency",a.projectId));
      await tx.insert(schema.deliverables).values({orgId:b.orgId,projectId:b.projectId,id:randomUUID(),stableNumber:1,createdBy:a.identities.manager.actorId});
    })).rejects.toMatchObject({cause:expect.objectContaining({code:"42501"})});
    await expect(business.transaction(async (tx) => {
      await bindScope(tx,identity(a,"contributor","agency",a.projectId));
      await tx.insert(schema.deliverables).values({orgId:a.orgId,projectId:a.projectId,id:randomUUID(),stableNumber:1,createdBy:a.identities.contributor.actorId});
    })).rejects.toMatchObject({cause:expect.objectContaining({code:"42501"})});
    await expectRejected(db=>db.query("INSERT INTO project_client_access(org_id,project_id,id,client_id,contact_id,role,granted_by,granted_at) VALUES($1,$2,$3,$4,$5,'reviewer',$6,now())",
      [a.orgId,a.unassignedProjectId,randomUUID(),a.clientId,b.contactId,a.identities.owner.actorId]),"23503");
  });
});

let scopeId: string;
let reviewId: string;
let decisionId: string;
let commitmentId: string;
let deliverableId: string;
let obligationId: string;

async function publishInitial(db: Client) {
  scopeId=randomUUID(); reviewId=randomUUID(); deliverableId=randomUUID(); obligationId=randomUUID();
  const base=[a.orgId,a.projectId];
  const owner=a.identities.owner.actorId;
  await db.query("INSERT INTO scope_versions(org_id,project_id,id,version_no,status,summary,inclusions,exclusions,dependencies,total_net,currency_code,currency_exponent,canonical_version,created_by) VALUES($1,$2,$3,1,'draft','Illustrative scope','','','',1000000,'USD',2,1,$4)",[...base,scopeId,owner]);
  await db.query("INSERT INTO deliverables(org_id,project_id,id,stable_number,created_by) VALUES($1,$2,$3,1,$4)",[...base,deliverableId,owner]);
  await db.query("INSERT INTO review_obligations(org_id,project_id,id,deliverable_id,obligation_no,state) VALUES($1,$2,$3,$4,1,'planned')",[...base,obligationId,deliverableId]);
  await db.query("INSERT INTO scope_deliverables(org_id,project_id,scope_version_id,deliverable_id,obligation_id,sort_order,name,description,acceptance_criteria,inclusions,exclusions,dependencies,required,included,revision_limit,revision_unlimited) VALUES($1,$2,$3,$4,$5,0,'Example','','','','','',true,true,1,false)",[...base,scopeId,deliverableId,obligationId]);
  await db.query("UPDATE scope_versions SET status='pending',terms_hash=$4,published_at=now() WHERE (org_id,project_id,id)=($1,$2,$3)",[...base,scopeId,hash]);
  await db.query("INSERT INTO review_requests(org_id,project_id,id,kind,scope_version_id,state,published_at,created_by) SELECT org_id,project_id,$4,'scope',id,'pending',published_at,$5 FROM scope_versions WHERE (org_id,project_id,id)=($1,$2,$3)",[...base,scopeId,reviewId,owner]);
}
async function acceptInitial(db: Client) {
  const base=[a.orgId,a.projectId];
  decisionId=randomUUID(); commitmentId=randomUUID();
  await db.query("INSERT INTO decisions(org_id,project_id,id,review_id,authority_grant_id,actor_user_id,actor_name,actor_email,designation,authority_snapshot,target_hash,outcome,acceptance_statement,acknowledged,decided_at) VALUES($1,$2,$3,$4,$5,$6,'Synthetic approver','synthetic@example.invalid','scope_commercial','{}',$7,'approve','Accept example',true,now())",[...base,decisionId,reviewId,a.grantId,a.identities.approver.actorId,hash]);
  await db.query("UPDATE review_requests SET state='decided',closed_at=now() WHERE (org_id,project_id,id)=($1,$2,$3)",[...base,reviewId]);
  await db.query("UPDATE scope_versions SET status='approved',effective_no=1,decision_id=$4 WHERE (org_id,project_id,id)=($1,$2,$3)",[...base,scopeId,decisionId]);
  await db.query("INSERT INTO commitments(org_id,project_id,id,decision_id,scope_version_id,kind,signed_net,currency_code,effective_at) VALUES($1,$2,$3,$4,$5,'baseline',1000000,'USD',now())",[...base,commitmentId,decisionId,scopeId]);
  await db.query("UPDATE projects SET effective_scope_id=$3,currency_locked_at=now(),status='active' WHERE (org_id,id)=($1,$2)",[...base,scopeId]);
  await db.query("UPDATE review_obligations SET operative=true WHERE (org_id,project_id,id)=($1,$2,$3)",[...base,obligationId]);
}

describe("immutable scope, financial and concurrent operations", () => {
  it("publishes a frozen scope and accepts exactly one matching decision and commitment atomically", async () => {
    await inMigration(publishInitial);
    await expectRejected(db=>db.query("UPDATE scope_versions SET summary='Tampered' WHERE (org_id,project_id,id)=($1,$2,$3)",[a.orgId,a.projectId,scopeId]),"55000");
    await expectRejected(db=>db.query("DELETE FROM scope_deliverables WHERE (org_id,project_id,scope_version_id)=($1,$2,$3)",[a.orgId,a.projectId,scopeId]),"55000");
    await expect(business.transaction(async tx=>{
      await bindScope(tx,identity(a,"manager","agency",a.projectId));
      await tx.execute(sql`UPDATE scope_versions SET status='rejected' WHERE org_id=${a.orgId}::uuid AND project_id=${a.projectId}::uuid AND id=${scopeId}::uuid`);
    })).rejects.toMatchObject({cause:expect.objectContaining({code:"42501"})});
    await expectRejected(db=>db.query("INSERT INTO decisions(org_id,project_id,id,review_id,authority_grant_id,actor_user_id,actor_name,actor_email,designation,authority_snapshot,target_hash,outcome,acceptance_statement,acknowledged,decided_at) VALUES($1,$2,$3,$4,$5,$6,'Reviewer','synthetic@example.invalid','scope_commercial','{}',$7,'approve','Accept',true,now())",
      [a.orgId,a.projectId,randomUUID(),reviewId,a.grantId,a.identities.reviewer.actorId,hash]),"23514");
    await inMigration(acceptInitial);
    await expectRejected(db=>db.query("UPDATE decisions SET reason='Tampered' WHERE (org_id,project_id,id)=($1,$2,$3)",[a.orgId,a.projectId,decisionId]),"55000");
    await expectRejected(db=>db.query("UPDATE projects SET effective_scope_id=NULL WHERE (org_id,id)=($1,$2)",[a.orgId,a.projectId]),"23514");
    await expectRejected(db=>db.query("UPDATE projects SET currency_code='INR' WHERE (org_id,id)=($1,$2)",[a.orgId,a.projectId]),"55000");
    await expectRejected(db=>db.query("INSERT INTO submissions(org_id,project_id,id,deliverable_id,obligation_id,scope_version_id,version_no,state,notes,canonical_version,created_by) VALUES($1,$2,$3,$4,$5,$6,1,'draft','',1,$7)",
     [a.orgId,a.unassignedProjectId,randomUUID(),deliverableId,obligationId,scopeId,a.identities.owner.actorId]),"23514");
  });
  it("keeps agency-only feedback out of client projections and blocks shared replies to internal notes", async () => {
    const parent=randomUUID();
    await inMigration(async db=>{
      await db.query("INSERT INTO feedback(org_id,project_id,id,review_id,kind,body,visibility,author_name,author_role,created_by) VALUES($1,$2,$3,$4,'comment','internal secret fixture','internal','Owner','owner',$5)",[a.orgId,a.projectId,parent,reviewId,a.identities.owner.actorId]);
      await db.query("INSERT INTO feedback(org_id,project_id,id,review_id,kind,body,visibility,author_name,author_role,created_by) VALUES($1,$2,$3,$4,'comment','shared fixture','shared','Owner','owner',$5)",[a.orgId,a.projectId,randomUUID(),reviewId,a.identities.owner.actorId]);
    });
    const rows = await clientDb.transaction(async tx=>{await bindScope(tx,identity(a,"approver","client",a.projectId));return tx.select().from(schema.clientFeedback);});
    expect(rows.map(r=>r.body)).toEqual(["shared fixture"]);
    await expectRejected(db=>db.query("INSERT INTO feedback(org_id,project_id,id,review_id,parent_feedback_id,kind,body,visibility,author_name,author_role,created_by) VALUES($1,$2,$3,$4,$5,'comment','invalid','shared','Owner','owner',$6)",[a.orgId,a.projectId,randomUUID(),reviewId,parent,a.identities.owner.actorId]),"23514");
  });
  it("records exact invoice and partial receipt, rejects excess funding and inconsistent totals", async () => {
    const invoice=randomUUID(), allocation=randomUUID(), receipt=randomUUID();
    const base=[a.orgId,a.projectId];
    const actor=a.identities.owner.actorId;
    await inMigration(async db=>{
      await db.query("INSERT INTO financial_events(org_id,project_id,id,event_no,kind,reference,event_date,effective_at,currency_code,net,tax,gross,canonical_version,created_by) VALUES($1,$2,$3,1,'invoice','I-1',current_date,now(),'USD',600000,60000,660000,1,$4)",[...base,invoice,actor]);
      await db.query("INSERT INTO invoice_allocations(org_id,project_id,id,event_id,commitment_id,line_no,description,signed_net,signed_tax,signed_gross) VALUES($1,$2,$3,$4,$5,1,'Example',600000,60000,660000)",[...base,allocation,invoice,commitmentId]);
      await db.query("INSERT INTO financial_events(org_id,project_id,id,event_no,kind,reference,event_date,effective_at,currency_code,gross,canonical_version,created_by) VALUES($1,$2,$3,2,'receipt','R-1',current_date,now(),'USD',400000,1,$4)",[...base,receipt,actor]);
      await db.query("INSERT INTO receipt_allocations(org_id,project_id,id,event_id,receipt_event_id,invoice_event_id,line_no,signed_gross) VALUES($1,$2,$3,$4,$4,$5,1,400000)",[...base,randomUUID(),receipt,invoice]);
    });
    const result=await migrator.query("SELECT (SELECT sum(signed_net) FROM invoice_allocations WHERE org_id=$1 AND project_id=$2) AS invoiced,(SELECT sum(signed_gross) FROM receipt_allocations WHERE org_id=$1 AND project_id=$2) AS collected",[...base]);
    expect(result.rows[0]).toEqual({invoiced:"600000",collected:"400000"});
    const excess=randomUUID();
    await expectRejected(async db=>{
      await db.query("INSERT INTO financial_events(org_id,project_id,id,event_no,kind,reference,event_date,effective_at,currency_code,net,tax,gross,canonical_version,created_by) VALUES($1,$2,$3,3,'invoice','I-2',current_date,now(),'USD',400001,0,400001,1,$4)",[...base,excess,actor]);
      await db.query("INSERT INTO invoice_allocations(org_id,project_id,id,event_id,commitment_id,line_no,description,signed_net,signed_tax,signed_gross) VALUES($1,$2,$3,$4,$5,1,'Over cap',400001,0,400001)",[...base,randomUUID(),excess,commitmentId]);
    },"23514");
    await expectRejected(db=>db.query("INSERT INTO financial_events(org_id,project_id,id,event_no,kind,reference,event_date,effective_at,currency_code,net,tax,gross,canonical_version,created_by) VALUES($1,$2,$3,3,'invoice','I-3',current_date,now(),'USD',100,0,100,1,$4)",[...base,randomUUID(),actor]),"23514");
    await expectRejected(db=>db.query("INSERT INTO financial_events(org_id,project_id,id,event_no,kind,reference,event_date,effective_at,currency_code,net,tax,gross,canonical_version,created_by) VALUES($1,$2,$3,3,'invoice',' i-1 ',current_date,now(),'USD',100,0,100,1,$4)",[...base,randomUUID(),actor]),"23505");
    await expectRejected(db=>db.query("DELETE FROM financial_events WHERE (org_id,project_id,id)=($1,$2,$3)",[...base,invoice]),"55000");
    const exact=await migrator.query("SELECT round(2.5::numeric) AS positive,round(-2.5::numeric) AS negative,ordyn_private.round_ratio(1180*100000000::numeric,118000000) AS inclusive,99999999999999999999::numeric(20,0)::text AS large");
    expect(exact.rows[0]).toEqual({positive:"3",negative:"-3",inclusive:"1000",large:"99999999999999999999"});
  });
  it("serializes conflicting publications and applies independent pending quote decisions once", async () => {
    const base=[a.orgId,a.projectId], actor=a.identities.owner.actorId;
    const drafts:string[]=[];
    await inMigration(async db=>{
      for (const [number,field] of [[1,"summary"],[2,"summary"],[3,"exclusions"]] as const) {
        const order=randomUUID(), quote=randomUUID(); drafts.push(quote);
        await db.query("INSERT INTO change_orders(org_id,project_id,id,order_number,created_by) VALUES($1,$2,$3,$4,$5)",[...base,order,number,actor]);
        const net=number===3?"0":"150000";
        await db.query("INSERT INTO quote_versions(org_id,project_id,id,order_id,version_no,base_scope_id,status,currency_code,currency_exponent,net_delta,tax_delta,gross_delta,terms,schedule_impact,rounding_policy,canonical_version,created_by) VALUES($1,$2,$3,$4,1,$5,'draft','USD',2,$7,0,$7,'Example','none','v1',1,$6)",[...base,quote,order,scopeId,actor,net]);
        if(net!=="0")await db.query("INSERT INTO quote_lines(org_id,project_id,id,quote_version_id,line_no,description,quantity,unit_price_minor,tax_treatment,net,tax,gross) VALUES($1,$2,$3,$4,1,'Example',1,$5,'exempt',$5,0,$5)",[...base,randomUUID(),quote,net]);
        await db.query("INSERT INTO quote_amendments(org_id,project_id,id,quote_version_id,target_kind,operation,field_group,expected_content,proposed_content,expected_hash) VALUES($1,$2,$3,$4,'project','update',$5,'{}','{}',$6)",[...base,randomUUID(),quote,field,hash]);
      }
    });
    const publish = async (quote:string) => {
      const db=new Client({connectionString:connection("migration_owner")});
      await db.connect();
      try {
        await db.query("BEGIN");await db.query("SET LOCAL ROLE migration_owner");
        await db.query("UPDATE quote_versions SET status='pending',terms_hash=$4,published_at=now(),expires_at=now()+interval '1 day' WHERE (org_id,project_id,id)=($1,$2,$3)",[...base,quote,hash]);
        await db.query("UPDATE change_orders o SET current_version_id=q.id FROM quote_versions q WHERE (q.org_id,q.project_id,q.id)=($1,$2,$3) AND (o.org_id,o.project_id,o.id)=(q.org_id,q.project_id,q.order_id)",[...base,quote]);
        await db.query("INSERT INTO review_requests(org_id,project_id,id,kind,quote_version_id,state,published_at,expires_at,created_by) SELECT org_id,project_id,$4,'quote',id,'pending',published_at,expires_at,$5 FROM quote_versions WHERE (org_id,project_id,id)=($1,$2,$3)",[...base,quote,randomUUID(),actor]);
        await db.query("COMMIT");
      } catch(error) {await db.query("ROLLBACK");throw error;} finally {await db.end();}
    };
    const outcomes=await Promise.allSettled(drafts.slice(0,2).map(publish));
    expect(outcomes.filter(outcome=>outcome.status==="fulfilled")).toHaveLength(1);
    expect(outcomes.filter(outcome=>outcome.status==="rejected")).toHaveLength(1);
    await publish(drafts[2]);
    const pending=await migrator.query("SELECT id FROM quote_versions WHERE (org_id,project_id)=($1,$2) AND status='pending'",base);
    expect(pending.rows).toHaveLength(2);
    // Exercise deferred SQL guards with synthetic accepted snapshots; T12 owns
    // canonical patch comparison and the actual approval command.
    const accept=async (quote:string)=>{
      const db=new Client({connectionString:connection("migration_owner")});
      await db.connect();
      try {
        await db.query("BEGIN");await db.query("SET LOCAL ROLE migration_owner");
        await db.query("SELECT id FROM projects WHERE (org_id,id)=($1,$2) FOR UPDATE",base);
        const {rows:[current]}=await db.query("SELECT s.* FROM projects p JOIN scope_versions s ON (s.org_id,s.project_id,s.id)=(p.org_id,p.id,p.effective_scope_id) WHERE (p.org_id,p.id)=($1,$2)",base);
        const {rows:[q]}=await db.query("SELECT q.*,r.id AS review_id,m.field_group FROM quote_versions q JOIN review_requests r ON (r.org_id,r.project_id,r.quote_version_id)=(q.org_id,q.project_id,q.id) JOIN quote_amendments m ON (m.org_id,m.project_id,m.quote_version_id)=(q.org_id,q.project_id,q.id) WHERE (q.org_id,q.project_id,q.id)=($1,$2,$3)",[...base,quote]);
        const decision=randomUUID(), successor=randomUUID();
        await db.query("INSERT INTO decisions(org_id,project_id,id,review_id,authority_grant_id,actor_user_id,actor_name,actor_email,designation,authority_snapshot,target_hash,outcome,acceptance_statement,acknowledged,decided_at) VALUES($1,$2,$3,$4,$5,$6,'Approver','synthetic@example.invalid','scope_commercial','{}',$7,'approve','Accept sample',true,now())",
          [...base,decision,q.review_id,a.grantId,a.identities.approver.actorId,hash]);
        const total=(BigInt(current.total_net)+BigInt(q.net_delta)).toString();
        await db.query("INSERT INTO scope_versions(org_id,project_id,id,version_no,predecessor_id,status,summary,inclusions,exclusions,dependencies,total_net,currency_code,currency_exponent,canonical_version,applied_from_quote_id,created_by) VALUES($1,$2,$3,$4,$5,'draft',$6,$7,$8,$9,$10,'USD',2,1,$11,$12)",
          [...base,successor,current.version_no+1,current.id,q.field_group==="summary"?"Revised summary":current.summary,current.inclusions,q.field_group==="exclusions"?"Revised exclusions":current.exclusions,current.dependencies,total,quote,actor]);
        await db.query("INSERT INTO scope_deliverables(org_id,project_id,scope_version_id,deliverable_id,obligation_id,sort_order,name,description,acceptance_criteria,inclusions,exclusions,dependencies,required,included,due_date,revision_limit,revision_unlimited) SELECT org_id,project_id,$4,deliverable_id,obligation_id,sort_order,name,description,acceptance_criteria,inclusions,exclusions,dependencies,required,included,due_date,revision_limit,revision_unlimited FROM scope_deliverables WHERE (org_id,project_id,scope_version_id)=($1,$2,$3)",[...base,current.id,successor]);
        await db.query("UPDATE review_requests SET state='decided',closed_at=now() WHERE (org_id,project_id,id)=($1,$2,$3)",[...base,q.review_id]);
        await db.query("UPDATE quote_versions SET status='approved',decision_id=$4 WHERE (org_id,project_id,id)=($1,$2,$3)",[...base,quote,decision]);
        await db.query("UPDATE scope_versions SET status='approved',effective_no=$4,decision_id=$5,published_at=now(),terms_hash=$6 WHERE (org_id,project_id,id)=($1,$2,$3)",[...base,successor,current.effective_no+1,decision,hash]);
        const lines=await db.query("SELECT id,net FROM quote_lines WHERE (org_id,project_id,quote_version_id)=($1,$2,$3)",[...base,quote]);
        for(const line of lines.rows.length?lines.rows:[{id:null,net:"0"}]){
          await db.query("INSERT INTO commitments(org_id,project_id,id,decision_id,scope_version_id,quote_line_id,kind,signed_net,currency_code,effective_at) VALUES($1,$2,$3,$4,$5,$6,'change',$7,'USD',now())",[...base,randomUUID(),decision,successor,line.id,line.net]);
        }
        await db.query("UPDATE projects SET effective_scope_id=$3,next_scope_version=$4 WHERE (org_id,id)=($1,$2)",[...base,successor,current.version_no+2]);
        await db.query("COMMIT");
      } catch(error){await db.query("ROLLBACK");throw error;} finally{await db.end();}
    };
    const applied=await Promise.allSettled([accept(pending.rows[0].id),accept(pending.rows[1].id),accept(pending.rows[0].id)]);
    expect(applied.filter(outcome=>outcome.status==="fulfilled")).toHaveLength(2);
    expect(applied.filter(outcome=>outcome.status==="rejected")).toHaveLength(1);
    const final=await migrator.query("SELECT s.total_net,s.effective_no,s.summary,s.exclusions FROM projects p JOIN scope_versions s ON (s.org_id,s.project_id,s.id)=(p.org_id,p.id,p.effective_scope_id) WHERE (p.org_id,p.id)=($1,$2)",base);
    expect(final.rows[0]).toEqual({total_net:"1150000",effective_no:3,summary:"Revised summary",exclusions:"Revised exclusions"});
    expect((await migrator.query("SELECT count(*)::int AS count FROM commitments WHERE (org_id,project_id)=($1,$2)",base)).rows[0].count).toBe(3);
  });
  it("enforces durable idempotency and queue dedupe under concurrent attempts", async () => {
    const key=randomUUID();
    const attempt=async ()=>{
      const db=new Client({connectionString:connection("migration_owner")});await db.connect();
      try {
        await db.query("SET ROLE migration_owner");
        return await db.query("INSERT INTO idempotency_records(id,org_id,project_id,actor_user_id,command,operation_key,request_digest) VALUES($1,$2,$3,$4,'synthetic',$5,$6)",
          [randomUUID(),a.orgId,a.projectId,a.identities.owner.actorId,key,hash]);
      } finally { await db.end(); }
    };
    const results=await Promise.allSettled([attempt(),attempt()]);
    expect(results.filter(r=>r.status==="fulfilled")).toHaveLength(1);
    expect(results.find(r=>r.status==="rejected")).toMatchObject({reason:{code:"23505"}});
    const result=await business.transaction(async tx=>{
      await bindScope(tx,identity(a,"owner","agency",a.projectId));
      return tx.execute(sql`SELECT current_setting('ordyn.org_id') AS org`);
    });
    expect(result.rows[0].org).toBe(a.orgId);
  });
  it("serializes the last available revision round and preserves an audited reversal", async () => {
    const base=[a.orgId,a.projectId], actor=a.identities.owner.actorId;
    const submission=randomUUID(), review=randomUUID(), rounds=[randomUUID(),randomUUID()];
    await inMigration(async db=>{
      const {rows:[effective]}=await db.query("SELECT effective_scope_id FROM projects WHERE (org_id,id)=($1,$2)",base);
      await db.query("INSERT INTO submissions(org_id,project_id,id,deliverable_id,obligation_id,scope_version_id,version_no,state,notes,canonical_version,created_by) VALUES($1,$2,$3,$4,$5,$6,1,'draft','Example',1,$7)",[...base,submission,deliverableId,obligationId,effective.effective_scope_id,actor]);
      await db.query("UPDATE submissions SET state='published',published_at=now(),terms_hash=$4 WHERE (org_id,project_id,id)=($1,$2,$3)",[...base,submission,hash]);
      await db.query("INSERT INTO review_requests(org_id,project_id,id,kind,submission_id,obligation_id,state,published_at,created_by) SELECT org_id,project_id,$4,'submission',id,obligation_id,'pending',published_at,$5 FROM submissions WHERE (org_id,project_id,id)=($1,$2,$3)",[...base,submission,review,actor]);
      for(const [index,round] of rounds.entries()){
        const feedback=randomUUID();
        await db.query("INSERT INTO feedback(org_id,project_id,id,review_id,kind,body,visibility,author_name,author_role,created_by) VALUES($1,$2,$3,$4,'revision_request','Example revision','shared','Reviewer','reviewer',$5)",[...base,feedback,review,a.identities.reviewer.actorId]);
        await db.query("INSERT INTO revision_rounds(org_id,project_id,id,submission_id,deliverable_id,state,round_no,created_by) VALUES($1,$2,$3,$4,$5,'draft',$6,$7)",[...base,round,submission,deliverableId,index+1,actor]);
        await db.query("INSERT INTO revision_items(org_id,project_id,round_id,feedback_id,classification,classified_by,classified_at) VALUES($1,$2,$3,$4,'included',$5,now())",[...base,round,feedback,actor]);
      }
    });
    const confirm=async(round:string)=>{
      const db=new Client({connectionString:connection("migration_owner")});
      await db.connect();
      try{
        await db.query("BEGIN");await db.query("SET LOCAL ROLE migration_owner");
        await db.query("SELECT id FROM projects WHERE (org_id,id)=($1,$2) FOR UPDATE",base);
        await db.query("UPDATE revision_rounds SET state='confirmed',confirmed_by=$4,confirmed_at=now() WHERE (org_id,project_id,id)=($1,$2,$3)",[...base,round,actor]);
        await db.query("INSERT INTO revision_events(org_id,project_id,id,round_id,deliverable_id,kind,consumed_delta,created_by) VALUES($1,$2,$3,$4,$5,'confirmation',1,$6)",[...base,randomUUID(),round,deliverableId,actor]);
        await db.query("COMMIT");
      }catch(error){await db.query("ROLLBACK");throw error;}finally{await db.end();}
    };
    const results=await Promise.allSettled(rounds.map(confirm));
    expect(results.filter(r=>r.status==="fulfilled")).toHaveLength(1);
    expect(results.find(r=>r.status==="rejected")).toMatchObject({reason:{code:"23514"}});
    const {rows:[entry]}=await migrator.query("SELECT id,round_id FROM revision_events WHERE (org_id,project_id,deliverable_id)=($1,$2,$3) AND kind='confirmation'",[...base,deliverableId]);
    await inMigration(async db=>{
      await db.query("UPDATE revision_rounds SET state='reversed' WHERE (org_id,project_id,id)=($1,$2,$3)",[...base,entry.round_id]);
      await db.query("INSERT INTO revision_events(org_id,project_id,id,round_id,deliverable_id,kind,consumed_delta,reverses_event_id,reason,created_by) VALUES($1,$2,$3,$4,$5,'reversal',-1,$6,'Synthetic correction',$7)",[...base,randomUUID(),entry.round_id,deliverableId,entry.id,actor]);
      await db.query("INSERT INTO audit_events(org_id,id,project_id,actor_kind,actor_user_id,actor_role,action,target_type,target_id,occurred_at,correlation_id,outcome,metadata) VALUES($1,$2,$3,'human',$4,'owner','revision.reverse','revision_round',$5,now(),$6,'success','{}')",[a.orgId,randomUUID(),a.projectId,actor,entry.round_id,randomUUID()]);
    });
    const consumption=await migrator.query("SELECT sum(consumed_delta) AS consumed FROM revision_events WHERE (org_id,project_id,deliverable_id)=($1,$2,$3)",[...base,deliverableId]);
    expect(consumption.rows[0].consumed).toBe("0");
  });
  it("rejects unscanned assets and cross-project references, then freezes synthetic clean evidence", async()=>{
    const base=[a.orgId,a.projectId], actor=a.identities.owner.actorId;
    const submission=randomUUID(), attachment=randomUUID(), asset=randomUUID(), outside=randomUUID();
    await inMigration(async db=>{
      const {rows:[effective]}=await db.query("SELECT effective_scope_id FROM projects WHERE (org_id,id)=($1,$2)",base);
      await db.query("INSERT INTO submissions(org_id,project_id,id,deliverable_id,obligation_id,scope_version_id,version_no,state,notes,canonical_version,created_by) VALUES($1,$2,$3,$4,$5,$6,2,'draft','Example',1,$7)",[...base,submission,deliverableId,obligationId,effective.effective_scope_id,actor]);
      for(const [project,id] of [[a.projectId,attachment],[a.unassignedProjectId,outside]]){
        await db.query("INSERT INTO attachments(org_id,project_id,id,purpose,provider,bucket,object_key,original_filename,declared_bytes,state,visibility,created_by) VALUES($1,$2,$3,'submission','local','fixture',$4,'fixture.txt',10,'quarantined','shared',$5)",[a.orgId,project,id,id,actor]);
      }
      await db.query("INSERT INTO submission_assets(org_id,project_id,id,submission_id,sort_order,attachment_id,label,observed_digest) VALUES($1,$2,$3,$4,0,$5,'Synthetic asset',$6)",[...base,asset,submission,attachment,hash]);
    });
    await expectRejected(db=>db.query("INSERT INTO submission_assets(org_id,project_id,id,submission_id,sort_order,attachment_id,label) VALUES($1,$2,$3,$4,1,$5,'Wrong scope')",[...base,randomUUID(),submission,outside]),"23503");
    const publish=(db:Client)=>db.query("UPDATE submissions SET state='published',published_at=now(),terms_hash=$4 WHERE (org_id,project_id,id)=($1,$2,$3)",[...base,submission,hash]);
    await expectRejected(publish,"23514");
    await expectRejected(db=>db.query("UPDATE attachments SET state='clean' WHERE (org_id,id)=($1,$2)",[a.orgId,attachment]),"23514");
    await inMigration(async db=>{
      await db.query("UPDATE attachments SET state='clean',verified_bytes=10,verified_mime='text/plain',sha256=$3,scan_result='clean',scanner_version='synthetic-test',definitions_at=now(),scanned_at=now() WHERE (org_id,id)=($1,$2)",[a.orgId,attachment,hash]);
      await publish(db);
    });
    await expectRejected(db=>db.query("UPDATE attachments SET object_key='replacement' WHERE (org_id,id)=($1,$2)",[a.orgId,attachment]),"55000");
    await expectRejected(db=>db.query("DELETE FROM submission_assets WHERE (org_id,project_id,id)=($1,$2,$3)",[...base,asset]),"55000");
  });
});
