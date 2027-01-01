import { randomUUID } from "node:crypto";
import { loadEnvFile } from "node:process";
import { Client } from "pg";
import { sql } from "drizzle-orm";
import {manageParticipant} from "../../src/server/db/directory";
import { drizzle } from "drizzle-orm/node-postgres";
import { expect, it } from "vitest";
import { createTenantFixture } from "../fixtures/database";
import { bindScope } from "../../src/server/db/scope";
import {scopeCommand,readScope,readScopeOverview,decideScope} from "../../src/server/db/scopes";
import {submissionCommand,readSubmission,decideSubmission} from "../../src/server/db/submissions";
import {addFeedback,readFeedback,readRevision,revisionCommand} from "../../src/server/db/revisions";
import {correctionCommand,decideCorrection,readCorrection} from "../../src/server/db/corrections";
import {reserveFile,readPrivateFile,fileStatus} from "../../src/server/db/files";
import {readDeliveryOverview} from "../../src/server/db/deliverables";
import type {ScopeDraft} from "../../src/server/db/scope-contract";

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
async function scoped<T>(f: Fixture, who: keyof Fixture["identities"], run: (tx: Parameters<Parameters<ReturnType<typeof drizzle>["transaction"]>[0]>[0]) => Promise<T>, orgId = f.orgId,portal:"agency"|"client"="agency") {
  const db = new Client({ connectionString: connection(portal==="agency"?"business_runtime":"client_runtime") });
  await db.connect();
  try {
    return await drizzle(db).transaction(async tx => {
      const identity = f.identities[who];
      await bindScope(tx,{ orgId, actorId: identity.actorId, sessionId: identity.sessionId, portal });
      return run(tx);
    });
  } finally { await db.end(); }
}





const draft:ScopeDraft={summary:"Website redesign",inclusions:"One website",exclusions:"Hosting",dependencies:"Client assets",agreedStart:"2027-01-01",agreedEnd:"2027-02-01",totalNet:"125000",deliverables:[{position:0,name:"Design",description:"Design pages",acceptanceCriteria:"Approved design",inclusions:"One draft",exclusions:"Extra pages",dependencies:"Assets",required:true,included:true,dueDate:"2027-01-25",revisionLimit:2,revisionUnlimited:false}]};
function projectBase(f:Fixture){return {orgId:f.orgId,projectId:f.projectId,intent:randomUUID()};}
it("creates guarded stable scope drafts, supersedes only the named proposal, and records an exact approved baseline",async()=>{
 const f=await admin(db=>fixture(db));const create={...projectBase(f),op:"create",scope:draft} as const;
 const run=()=>scoped(f,"manager",tx=>scopeCommand(tx,create));const [id,retry]=await Promise.all([run(),run()]);expect(id).toBe(retry);
 const initial=await scoped(f,"manager",tx=>readScope(tx,f.orgId,f.projectId,id));expect(initial.status).toBe("draft");
 await expect(scoped(f,"reviewer",tx=>readScope(tx,f.orgId,f.projectId,id),f.orgId,"client")).rejects.toThrow();
 const doc={...draft,summary:"Updated website scope",deliverables:[{...draft.deliverables[0],deliverableId:initial.document.deliverables[0].deliverableId}]};
 const save={...projectBase(f),op:"save",scopeVersionId:id,guard:initial.guard!,scope:doc} as const;
 await scoped(f,"manager",tx=>scopeCommand(tx,save));const updated=await scoped(f,"manager",tx=>readScope(tx,f.orgId,f.projectId,id));expect(updated.guard).not.toBe(initial.guard);expect(updated.document.deliverables[0].deliverableId).toBe(initial.document.deliverables[0].deliverableId);
 await expect(scoped(f,"owner",tx=>scopeCommand(tx,{...save,intent:randomUUID()}))).rejects.toMatchObject({cause:{message:"STALE_STATE"}});
 const publish={...projectBase(f),op:"publish",scopeVersionId:id,expectedDraftDigest:updated.guard!,supersedePendingReviewId:null} as const;
 const r1=await scoped(f,"manager",tx=>scopeCommand(tx,publish));expect(await scoped(f,"manager",tx=>scopeCommand(tx,publish))).toBe(r1);
 const second=await scoped(f,"manager",tx=>scopeCommand(tx,{...projectBase(f),op:"create",scope:{...doc,totalNet:"150000"}}));const next=await scoped(f,"manager",tx=>readScope(tx,f.orgId,f.projectId,second));
 await expect(scoped(f,"manager",tx=>scopeCommand(tx,{...projectBase(f),op:"publish",scopeVersionId:second,expectedDraftDigest:next.guard!,supersedePendingReviewId:null}))).rejects.toMatchObject({cause:{message:"CHANGE_CONFLICT"}});
 const reviewId=await scoped(f,"manager",tx=>scopeCommand(tx,{...projectBase(f),op:"publish",scopeVersionId:second,expectedDraftDigest:next.guard!,supersedePendingReviewId:r1}));
 expect((await scoped(f,"approver",tx=>readScope(tx,f.orgId,f.projectId,id),f.orgId,"client")).status).toBe("superseded");
 const published=await scoped(f,"approver",tx=>readScope(tx,f.orgId,f.projectId,second),f.orgId,"client");expect(published.canDecide).toBe(true);expect(published.hash).toBe(next.guard);
 const decision={...projectBase(f),targetKind:"scope",reviewId,targetId:second,termsHash:published.hash!,decision:"approve",acknowledged:true,acknowledgementText:published.acknowledgementText!} as const;
 await expect(scoped(f,"reviewer",tx=>decideScope(tx,decision),f.orgId,"client")).rejects.toMatchObject({cause:{code:"42501"}});
 await expect(scoped(f,"approver",tx=>decideScope(tx,{...decision,acknowledgementText:"Incorrect statement"}),f.orgId,"client")).rejects.toMatchObject({cause:{message:"ACKNOWLEDGEMENT_REQUIRED"}});
 const accept=()=>scoped(f,"approver",tx=>decideScope(tx,decision),f.orgId,"client");const [receipt,again]=await Promise.all([accept(),accept()]);expect(receipt).toBe(again);
 const approved=await scoped(f,"owner",tx=>readScope(tx,f.orgId,f.projectId,second));expect(approved).toMatchObject({status:"approved",currentEffective:true,effectiveNo:1,receipt:{id:receipt,outcome:"approve"}});
 await admin(async db=>{expect((await db.query("select signed_net::text from commitments where org_id=$1 and project_id=$2",[f.orgId,f.projectId])).rows).toEqual([{signed_net:"150000"}]);expect((await db.query("select count(*)::int as count from review_obligations where org_id=$1 and project_id=$2 and operative",[f.orgId,f.projectId])).rows[0].count).toBe(1);expect((await db.query("select count(*)::int as count from notifications where org_id=$1 and project_id=$2",[f.orgId,f.projectId])).rows[0].count).toBeGreaterThan(1);});
 expect((await scoped(f,"owner",tx=>readScopeOverview(tx,f.orgId,f.projectId,"agency",f.identities.owner.actorId,{version:second,compare:id}))).compare?.changes.some(c=>c.label==="totalNet")).toBe(true);
 await expect(scoped(f,"manager",tx=>scopeCommand(tx,{...projectBase(f),op:"create",scope:draft}))).rejects.toMatchObject({cause:{message:"RESTRICTED"}});
});
it("preserves rejected scope evidence, forbids nonapprovers, and permits a new explicitly published version",async()=>{
 const f=await admin(db=>fixture(db));const id=await scoped(f,"owner",tx=>scopeCommand(tx,{...projectBase(f),op:"create",scope:draft}));const saved=await scoped(f,"owner",tx=>readScope(tx,f.orgId,f.projectId,id));
 const review=await scoped(f,"owner",tx=>scopeCommand(tx,{...projectBase(f),op:"publish",scopeVersionId:id,expectedDraftDigest:saved.guard!,supersedePendingReviewId:null}));
 await scoped(f,"approver",tx=>decideScope(tx,{...projectBase(f),targetKind:"scope",reviewId:review,targetId:id,termsHash:saved.guard!,decision:"request_changes",reason:"Clarify delivery dates"}),f.orgId,"client");
 const rejected=await scoped(f,"reviewer",tx=>readScope(tx,f.orgId,f.projectId,id),f.orgId,"client");expect(rejected).toMatchObject({status:"changes_requested",receipt:{outcome:"request_changes"}});
 await admin(async db=>{expect((await db.query("select count(*)::int as count from commitments where org_id=$1 and project_id=$2",[f.orgId,f.projectId])).rows[0].count).toBe(0);});
 const successor=await scoped(f,"manager",tx=>scopeCommand(tx,{...projectBase(f),op:"create",basedOnScopeId:id,scope:{...draft,deliverables:[{...draft.deliverables[0],deliverableId:rejected.document.deliverables[0].deliverableId}]}}));const s=await scoped(f,"manager",tx=>readScope(tx,f.orgId,f.projectId,successor));const nextReview=await scoped(f,"manager",tx=>scopeCommand(tx,{...projectBase(f),op:"publish",scopeVersionId:successor,expectedDraftDigest:s.guard!,supersedePendingReviewId:null}));
 await scoped(f,"manager",tx=>scopeCommand(tx,{...projectBase(f),op:"withdraw",scopeVersionId:successor,reviewId:nextReview,termsHash:s.guard!,reason:"Withdraw for clarification"}));expect((await scoped(f,"reviewer",tx=>readScope(tx,f.orgId,f.projectId,successor),f.orgId,"client")).status).toBe("withdrawn");
});

it("expires temporary authority at decision time and suppresses outdated review delivery",async()=>{
 const f=await admin(db=>fixture(db));
 const expiry=new Date(Date.now()+3000);
 await scoped(f,"owner",tx=>manageParticipant(tx,{op:"authority",orgId:f.orgId,projectId:f.projectId,designation:"scope_commercial",accessId:f.accessId,expectedGrantId:f.grantId,reason:"Temporary delegate",expiresAt:expiry.toISOString(),intent:randomUUID()}));
 const id=await scoped(f,"owner",tx=>scopeCommand(tx,{...projectBase(f),op:"create",scope:draft}));
 const saved=await scoped(f,"owner",tx=>readScope(tx,f.orgId,f.projectId,id));
 const review=await scoped(f,"owner",tx=>scopeCommand(tx,{...projectBase(f),op:"publish",scopeVersionId:id,expectedDraftDigest:saved.guard!,supersedePendingReviewId:null}));
 expect((await scoped(f,"approver",tx=>readScopeOverview(tx,f.orgId,f.projectId,"client",f.identities.approver.actorId),f.orgId,"client")).pending?.canDecide).toBe(true);
 const notice=await admin(async db=>(await db.query("select id from notifications where org_id=$1 and target_id=$2 and type='review'",[f.orgId,review])).rows[0].id as string);
 const path=await scoped(f,"approver",async tx=>(await tx.execute(sql`select ordyn_private.notification_path(${f.orgId}::uuid,${notice}::uuid) as path`)).rows[0]?.path,f.orgId,"client");
 expect(path).toBe("/client/projects/"+f.projectId+"/scope/versions/"+id+"?org="+f.orgId);
 await expect(scoped(f,"reviewer",tx=>readScope(tx,f.orgId,f.unassignedProjectId,id),f.orgId,"client")).rejects.toMatchObject({cause:{code:"42501"}});
 const claim=new Client({connectionString:connection("job_claim")}),worker=new Client({connectionString:connection("job_runtime")});
 await claim.connect();await worker.connect();
 try{
  const job=(await claim.query("select * from ordyn_private.claim_jobs_filtered(10,'email',$1)",[review])).rows[0];
  expect((await worker.query("select ordyn_private.prepare_identity_email($1,$2) as result",[job.id,job.lease_token])).rows[0].result).toMatchObject({type:"review"});
  await new Promise(resolve=>setTimeout(resolve,Math.max(0,expiry.getTime()-Date.now()+100)));
  expect((await worker.query("select ordyn_private.prepare_identity_email($1,$2) as result",[job.id,job.lease_token])).rows[0].result).toBeNull();
  const current=await scoped(f,"approver",tx=>readScope(tx,f.orgId,f.projectId,id),f.orgId,"client");
  expect(current.canDecide).toBe(false);
  const decision={...projectBase(f),reviewId:review,targetId:id,targetKind:"scope",termsHash:current.hash!,decision:"approve",acknowledged:true,acknowledgementText:current.acknowledgementText!} as const;
  await expect(scoped(f,"approver",tx=>decideScope(tx,decision),f.orgId,"client")).rejects.toMatchObject({cause:{code:"42501"}});
  await admin(async db=>expect((await db.query("select count(*)::int as count from decisions where org_id=$1 and project_id=$2",[f.orgId,f.projectId])).rows[0].count).toBe(0));
 }finally{await claim.end();await worker.end();}
});

async function approvedScope(f:Fixture,terms:ScopeDraft=draft){
 const id=await scoped(f,"owner",tx=>scopeCommand(tx,{...projectBase(f),op:"create",scope:terms}));
 const saved=await scoped(f,"owner",tx=>readScope(tx,f.orgId,f.projectId,id));
 const review=await scoped(f,"owner",tx=>scopeCommand(tx,{...projectBase(f),op:"publish",scopeVersionId:id,expectedDraftDigest:saved.guard!,supersedePendingReviewId:null}));
 const published=await scoped(f,"approver",tx=>readScope(tx,f.orgId,f.projectId,id),f.orgId,"client");
 await scoped(f,"approver",tx=>decideScope(tx,{...projectBase(f),reviewId:review,targetId:id,targetKind:"scope",termsHash:published.hash!,decision:"approve",acknowledged:true,acknowledgementText:published.acknowledgementText!}),f.orgId,"client");
 return {scopeVersionId:id,...saved.document.deliverables[0]};
}
it("publishes immutable submission versions, rejects stale decisions, and accepts only current operative work",async()=>{
 const f=await admin(db=>fixture(db)),d=await approvedScope(f);
 const input={...projectBase(f),op:"create",deliverableId:d.deliverableId,obligationId:d.obligationId,scopeVersionId:d.scopeVersionId,notes:"First design",assets:[{label:"Design reference",externalUrl:"https://example.invalid/design"}]} as const;
 const create=()=>scoped(f,"contributor",tx=>submissionCommand(tx,{...input,assets:[...input.assets]}));
 const [id,retry]=await Promise.all([create(),create()]);expect(id).toBe(retry);
 const saved=await scoped(f,"contributor",tx=>readSubmission(tx,f.orgId,f.projectId,id));expect(saved.state).toBe("draft");
 await expect(scoped(f,"reviewer",tx=>readSubmission(tx,f.orgId,f.projectId,id),f.orgId,"client")).rejects.toMatchObject({cause:{code:"42501"}});
 const publish={...projectBase(f),op:"publish",submissionId:id,expectedDraftDigest:saved.guard!,supersedePendingReviewId:null} as const;
 const review=await scoped(f,"contributor",tx=>submissionCommand(tx,publish));expect(await scoped(f,"contributor",tx=>submissionCommand(tx,publish))).toBe(review);
 const first=await scoped(f,"approver",tx=>readSubmission(tx,f.orgId,f.projectId,id),f.orgId,"client");expect(first.canDecide).toBe(true);
 const secondId=await scoped(f,"manager",tx=>submissionCommand(tx,{...input,intent:randomUUID(),notes:"Updated design",assets:[...input.assets],basedOnSubmissionId:id}));
 const second=await scoped(f,"manager",tx=>readSubmission(tx,f.orgId,f.projectId,secondId));
 await expect(scoped(f,"manager",tx=>submissionCommand(tx,{...publish,intent:randomUUID(),submissionId:secondId,expectedDraftDigest:second.guard!}))).rejects.toMatchObject({cause:{message:"CHANGE_CONFLICT"}});
 const currentReview=await scoped(f,"manager",tx=>submissionCommand(tx,{...publish,intent:randomUUID(),submissionId:secondId,expectedDraftDigest:second.guard!,supersedePendingReviewId:review}));
 const olderDecision={...projectBase(f),targetKind:"submission",reviewId:review,targetId:id,termsHash:first.hash!,decision:"approve",acknowledged:true,acknowledgementText:first.acknowledgementText!} as const;
 await expect(scoped(f,"approver",tx=>decideSubmission(tx,olderDecision),f.orgId,"client")).rejects.toMatchObject({cause:{message:"STALE_VERSION"}});
 const current=await scoped(f,"approver",tx=>readSubmission(tx,f.orgId,f.projectId,secondId),f.orgId,"client");
 const decision={...olderDecision,intent:randomUUID(),reviewId:currentReview,targetId:secondId,termsHash:current.hash!,acknowledgementText:current.acknowledgementText!};
 await expect(scoped(f,"reviewer",tx=>decideSubmission(tx,decision),f.orgId,"client")).rejects.toMatchObject({cause:{code:"42501"}});
 const accept=()=>scoped(f,"approver",tx=>decideSubmission(tx,decision),f.orgId,"client");const [receipt,again]=await Promise.all([accept(),accept()]);expect(receipt).toBe(again);
 expect(await scoped(f,"manager",tx=>readSubmission(tx,f.orgId,f.projectId,secondId))).toMatchObject({state:"accepted",receipt:{id:receipt,outcome:"approve"}});
 await expect(scoped(f,"manager",tx=>submissionCommand(tx,{...input,intent:randomUUID(),assets:[...input.assets]}))).rejects.toMatchObject({cause:{message:"STALE_VERSION"}});
 await admin(async db=>{expect((await db.query("select state,accepted_decision_id from review_obligations where org_id=$1 and project_id=$2 and id=$3",[f.orgId,f.projectId,d.obligationId])).rows[0]).toEqual({state:"accepted",accepted_decision_id:receipt});expect((await db.query("select count(*)::int as count from revision_events where org_id=$1",[f.orgId])).rows[0].count).toBe(0);});
});

it("keeps feedback private when required and reconciles grouped rounds, concurrency and audited reversal",async()=>{
 const f=await admin(db=>fixture(db)),d=await approvedScope(f);
 const submission=await scoped(f,"manager",tx=>submissionCommand(tx,{...projectBase(f),op:"create",deliverableId:d.deliverableId,obligationId:d.obligationId,scopeVersionId:d.scopeVersionId,notes:"Design",assets:[{label:"Design link",externalUrl:"https://example.invalid/design"}]}));
 const draftVersion=await scoped(f,"manager",tx=>readSubmission(tx,f.orgId,f.projectId,submission));
 const review=await scoped(f,"manager",tx=>submissionCommand(tx,{...projectBase(f),op:"publish",submissionId:submission,expectedDraftDigest:draftVersion.guard!,supersedePendingReviewId:null}));
 const feedback={...projectBase(f),reviewId:review,kind:"revision_request",visibility:"shared",body:"Change color"} as const;
 const add=(body:string)=>scoped(f,"reviewer",tx=>addFeedback(tx,{...feedback,intent:randomUUID(),body}),f.orgId,"client");
 const one=await add("Change color"),two=await add("Change font"),three=await add("Change layout"),four=await add("Change spacing"),five=await add("Correct spelling"),six=await add("Extra page");
 const secret=await scoped(f,"manager",tx=>addFeedback(tx,{...feedback,intent:randomUUID(),visibility:"internal",kind:"comment",body:"Agency-only note"}));
 await expect(scoped(f,"reviewer",tx=>addFeedback(tx,{...feedback,intent:randomUUID(),parentId:secret}),f.orgId,"client")).rejects.toMatchObject({cause:{message:"INVALID_REFERENCE"}});
 const visible=await scoped(f,"reviewer",tx=>readFeedback(tx,f.orgId,f.projectId,review,"client",f.identities.reviewer.actorId),f.orgId,"client");
 expect(visible.items.map(item=>item.id)).not.toContain(secret);expect(visible.items.length).toBe(6);
 const round=async(ids:string[],classification:"included"|"correction"|"out_of_scope"="included")=>scoped(f,"manager",tx=>revisionCommand(tx,{...projectBase(f),op:"create",submissionId:submission,deliverableId:d.deliverableId,items:ids.map(feedbackId=>({feedbackId,classification,internalReason:"Internal assessment",sharedReason:"Shared classification"}))}));
 const first=await round([one,two]);
 const initial=await scoped(f,"manager",tx=>readRevision(tx,f.orgId,f.projectId,first));expect(initial.allowance).toMatchObject({limit:2,consumed:0,remaining:2});
 const command={...projectBase(f),op:"confirm",roundId:first,expectedRoundRevision:initial.guard!,expectedAllowanceEpoch:initial.allowanceEpoch,sharedReason:"Included round"} as const;
 const confirm=()=>scoped(f,"manager",tx=>revisionCommand(tx,command));const [event,retry]=await Promise.all([confirm(),confirm()]);expect(event).toBe(retry);
 const clientRound=await scoped(f,"reviewer",tx=>readRevision(tx,f.orgId,f.projectId,first),f.orgId,"client");expect(clientRound.allowance.consumed).toBe(1);expect(clientRound.items.every(i=>i.internalReason===undefined)).toBe(true);
 const second=await round([three]),third=await round([four]);
 const [r2,r3]=await Promise.all([second,third].map(id=>scoped(f,"manager",tx=>readRevision(tx,f.orgId,f.projectId,id))));
 const race=await Promise.allSettled([r2,r3].map(r=>scoped(f,"manager",tx=>revisionCommand(tx,{...projectBase(f),op:"confirm",roundId:r.id,expectedRoundRevision:r.guard!,expectedAllowanceEpoch:r.allowanceEpoch}))));
 expect(race.filter(r=>r.status==="fulfilled")).toHaveLength(1);
 const failed=race[0].status==="rejected"?second:third;
 const remaining=await scoped(f,"manager",tx=>readRevision(tx,f.orgId,f.projectId,failed));expect(remaining.allowance.remaining).toBe(0);
 await expect(scoped(f,"manager",tx=>revisionCommand(tx,{...projectBase(f),op:"confirm",roundId:failed,expectedRoundRevision:remaining.guard!,expectedAllowanceEpoch:remaining.allowanceEpoch}))).rejects.toMatchObject({cause:{message:"ALLOWANCE_EXHAUSTED"}});
 const correct=await round([five],"correction"),outside=await round([six],"out_of_scope");
 for(const id of [correct,outside]){const r=await scoped(f,"manager",tx=>readRevision(tx,f.orgId,f.projectId,id));await scoped(f,"manager",tx=>revisionCommand(tx,{...projectBase(f),op:"confirm",roundId:id,expectedRoundRevision:r.guard!,expectedAllowanceEpoch:r.allowanceEpoch}));expect((await scoped(f,"manager",tx=>readRevision(tx,f.orgId,f.projectId,id))).allowance.consumed).toBe(2);}
 const reverse={...projectBase(f),op:"reverse",roundId:first,confirmationEventId:event,reason:"Mistaken classification"} as const;
 const revert=()=>scoped(f,"manager",tx=>revisionCommand(tx,reverse));const [reversal,repeated]=await Promise.all([revert(),revert()]);expect(reversal).toBe(repeated);
 expect(await scoped(f,"reviewer",tx=>readRevision(tx,f.orgId,f.projectId,first),f.orgId,"client")).toMatchObject({state:"reversed",allowance:{consumed:1,remaining:1},events:[{delta:1},{delta:-1,reason:"Mistaken classification"}]});
});

it("opens a new corrective obligation only after explicit approval and preserves the accepted evidence and allowance",async()=>{
 const f=await admin(db=>fixture(db)),d=await approvedScope(f);
 const input={...projectBase(f),op:"create",deliverableId:d.deliverableId,obligationId:d.obligationId,scopeVersionId:d.scopeVersionId,notes:"Design",assets:[{label:"Design link",externalUrl:"https://example.invalid/design"}]} as const;
 const submission=await scoped(f,"manager",tx=>submissionCommand(tx,{...input,assets:[...input.assets]}));
 const draftVersion=await scoped(f,"manager",tx=>readSubmission(tx,f.orgId,f.projectId,submission));
 const review=await scoped(f,"manager",tx=>submissionCommand(tx,{...projectBase(f),op:"publish",submissionId:submission,expectedDraftDigest:draftVersion.guard!,supersedePendingReviewId:null}));
 const published=await scoped(f,"approver",tx=>readSubmission(tx,f.orgId,f.projectId,submission),f.orgId,"client");
 const original=await scoped(f,"approver",tx=>decideSubmission(tx,{...projectBase(f),targetKind:"submission",reviewId:review,targetId:submission,termsHash:published.hash!,decision:"approve",acknowledged:true,acknowledgementText:published.acknowledgementText!}),f.orgId,"client");
 const create={...projectBase(f),op:"create",deliverableId:d.deliverableId,scopeVersionId:d.scopeVersionId,priorObligationId:d.obligationId,explanation:"Correct original typography",correctionTerms:"Remediate font against original acceptance criteria"} as const;
 const correction=await scoped(f,"manager",tx=>correctionCommand(tx,create));
 await expect(scoped(f,"reviewer",tx=>readCorrection(tx,f.orgId,f.projectId,correction),f.orgId,"client")).rejects.toMatchObject({cause:{code:"42501"}});
 const prepared=await scoped(f,"manager",tx=>readCorrection(tx,f.orgId,f.projectId,correction));
 const correctionReview=await scoped(f,"manager",tx=>correctionCommand(tx,{...projectBase(f),op:"publish",correctionId:correction,expectedDraftDigest:prepared.guard!}));
 const proposed=await scoped(f,"approver",tx=>readCorrection(tx,f.orgId,f.projectId,correction),f.orgId,"client");
 const decision={...projectBase(f),targetKind:"correction",reviewId:correctionReview,targetId:correction,termsHash:proposed.hash!,decision:"approve",acknowledged:true,acknowledgementText:proposed.acknowledgementText!} as const;
 await expect(scoped(f,"reviewer",tx=>decideCorrection(tx,decision),f.orgId,"client")).rejects.toMatchObject({cause:{code:"42501"}});
 const accept=()=>scoped(f,"approver",tx=>decideCorrection(tx,decision),f.orgId,"client");const [receipt,again]=await Promise.all([accept(),accept()]);expect(receipt).toBe(again);
 const successor=await admin(async db=>{const rows=(await db.query("select id,state,operative,accepted_decision_id,correction_authorization_id from review_obligations where (org_id,project_id,deliverable_id)=($1,$2,$3) order by obligation_no",[f.orgId,f.projectId,d.deliverableId])).rows;expect(rows).toHaveLength(2);expect(rows[0]).toMatchObject({state:"accepted",operative:false,accepted_decision_id:original});expect(rows[1]).toMatchObject({state:"planned",operative:true,correction_authorization_id:receipt});expect((await db.query("select count(*)::int as count from revision_events where org_id=$1",[f.orgId])).rows[0].count).toBe(0);expect((await db.query("select count(*)::int as count from commitments where org_id=$1",[f.orgId])).rows[0].count).toBe(1);return rows[1].id as string;});
 const id=await scoped(f,"manager",tx=>submissionCommand(tx,{...input,intent:randomUUID(),obligationId:successor,notes:"Remediation",assets:[...input.assets]}));
 expect((await scoped(f,"manager",tx=>readSubmission(tx,f.orgId,f.projectId,id))).document.obligationId).toBe(successor);
 const successorDraft=await scoped(f,"manager",tx=>readSubmission(tx,f.orgId,f.projectId,id));
 const successorReview=await scoped(f,"manager",tx=>submissionCommand(tx,{...projectBase(f),op:"publish",submissionId:id,expectedDraftDigest:successorDraft.guard!,supersedePendingReviewId:null}));
 const shown=await scoped(f,"approver",tx=>readSubmission(tx,f.orgId,f.projectId,id),f.orgId,"client");
 const withdraw={...projectBase(f),op:"withdraw",submissionId:id,reviewId:successorReview,termsHash:shown.hash!,reason:"Withdraw for additional remediation"} as const;
 expect(await scoped(f,"manager",tx=>submissionCommand(tx,withdraw))).toBe(successorReview);
 expect(await scoped(f,"manager",tx=>submissionCommand(tx,withdraw))).toBe(successorReview);
 await expect(scoped(f,"approver",tx=>decideSubmission(tx,{...projectBase(f),targetKind:"submission",reviewId:successorReview,targetId:id,termsHash:shown.hash!,decision:"approve",acknowledged:true,acknowledgementText:shown.acknowledgementText!}),f.orgId,"client")).rejects.toMatchObject({cause:{message:"STALE_VERSION"}});
 expect((await scoped(f,"reviewer",tx=>readSubmission(tx,f.orgId,f.projectId,id),f.orgId,"client")).state).toBe("withdrawn");
});

it.each([false,true])("enforces zero or unlimited allowance explicitly (unlimited=%s)",async(unlimited)=>{
 const f=await admin(db=>fixture(db)),d=await approvedScope(f,{...draft,deliverables:[{...draft.deliverables[0],revisionLimit:unlimited?null:0,revisionUnlimited:unlimited}]});
 const input={...projectBase(f),op:"create",deliverableId:d.deliverableId,obligationId:d.obligationId,scopeVersionId:d.scopeVersionId,notes:"Design",assets:[{label:"Design link",externalUrl:"https://example.invalid/design"}]} as const;
 const submission=await scoped(f,"manager",tx=>submissionCommand(tx,{...input,assets:[...input.assets]}));
 const version=await scoped(f,"manager",tx=>readSubmission(tx,f.orgId,f.projectId,submission));
 const review=await scoped(f,"manager",tx=>submissionCommand(tx,{...projectBase(f),op:"publish",submissionId:submission,expectedDraftDigest:version.guard!,supersedePendingReviewId:null}));
 const feedback=await scoped(f,"reviewer",tx=>addFeedback(tx,{...projectBase(f),reviewId:review,kind:"revision_request",visibility:"shared",body:"Adjust layout"}),f.orgId,"client");
 const create={...projectBase(f),op:"create",submissionId:submission,deliverableId:d.deliverableId,items:[{feedbackId:feedback,classification:"included"}]} as const;
 if(!unlimited){await expect(scoped(f,"manager",tx=>revisionCommand(tx,{...create,items:[...create.items]}))).rejects.toMatchObject({cause:{message:"ALLOWANCE_EXHAUSTED"}});return;}
 const round=await scoped(f,"manager",tx=>revisionCommand(tx,{...create,items:[...create.items]}));
 const saved=await scoped(f,"manager",tx=>readRevision(tx,f.orgId,f.projectId,round));
 await scoped(f,"manager",tx=>revisionCommand(tx,{...projectBase(f),op:"confirm",roundId:round,expectedRoundRevision:saved.guard!,expectedAllowanceEpoch:saved.allowanceEpoch}));
 expect((await scoped(f,"reviewer",tx=>readRevision(tx,f.orgId,f.projectId,round),f.orgId,"client")).allowance).toEqual({limit:null,unlimited:true,consumed:1,remaining:null});
});
it("rejects unscanned and cross-project files, and withholds draft details from the client",async()=>{
 const f=await admin(db=>fixture(db)),d=await approvedScope(f);
 const file=await scoped(f,"manager",tx=>reserveFile(tx,{orgId:f.orgId,projectId:f.projectId,purpose:"submission",visibility:"shared",filename:"pending.txt",byteLength:"10",claimedMime:"text/plain",intent:randomUUID()}));
 const outside=await scoped(f,"owner",tx=>reserveFile(tx,{orgId:f.orgId,projectId:f.unassignedProjectId,purpose:"submission",visibility:"shared",filename:"outside.txt",byteLength:"10",claimedMime:"text/plain",intent:randomUUID()}));
 const input={...projectBase(f),op:"create",deliverableId:d.deliverableId,obligationId:d.obligationId,scopeVersionId:d.scopeVersionId,notes:"File draft",assets:[{label:"Pending file",attachmentId:file.id}]} as const;
 await expect(scoped(f,"manager",tx=>submissionCommand(tx,{...input,assets:[{label:"Foreign project",attachmentId:outside.id}]}))).rejects.toMatchObject({cause:{message:"INVALID_REFERENCE"}});
 const submission=await scoped(f,"manager",tx=>submissionCommand(tx,{...input,assets:[...input.assets]}));
 const version=await scoped(f,"manager",tx=>readSubmission(tx,f.orgId,f.projectId,submission));expect(version.canPublish).toBe(false);
 await expect(scoped(f,"owner",tx=>submissionCommand(tx,{...projectBase(f),op:"publish",submissionId:submission,expectedDraftDigest:version.guard!,supersedePendingReviewId:null}))).rejects.toMatchObject({cause:{message:"FILE_NOT_CLEAN"}});
 const listing=await scoped(f,"reviewer",tx=>readDeliveryOverview(tx,f.orgId,f.projectId,"client",f.identities.reviewer.actorId,{deliverableId:d.deliverableId}),f.orgId,"client");
 expect(listing.submission).toBeNull();expect(listing.submissions).toEqual([]);
 await expect(scoped(f,"reviewer",tx=>readPrivateFile(tx,{orgId:f.orgId,projectId:f.projectId,attachmentId:file.id,portal:"client"}),f.orgId,"client")).rejects.toThrow();
});

it("queues a single authorized reminder and keeps unpublished file metadata from finance",async()=>{
 const f=await admin(db=>fixture(db)),d=await approvedScope(f);
 const submission=await scoped(f,"manager",tx=>submissionCommand(tx,{...projectBase(f),op:"create",deliverableId:d.deliverableId,obligationId:d.obligationId,scopeVersionId:d.scopeVersionId,notes:"Design",assets:[{label:"Design link",externalUrl:"https://example.invalid/design"}]}));
 const version=await scoped(f,"manager",tx=>readSubmission(tx,f.orgId,f.projectId,submission));
 const review=await scoped(f,"manager",tx=>submissionCommand(tx,{...projectBase(f),op:"publish",submissionId:submission,expectedDraftDigest:version.guard!,supersedePendingReviewId:null}));
 const intent=randomUUID();
 const remind=(who:"owner"|"manager"|"reviewer")=>scoped(f,who,async tx=>(await tx.execute(sql`select ordyn_private.remind_review(${f.orgId}::uuid,${f.projectId}::uuid,${review}::uuid,${intent}::uuid) as id`)).rows[0]?.id);
 const notice=await remind("manager");expect(await remind("manager")).toBe(notice);expect(await remind("owner")).toBe(notice);await expect(remind("reviewer")).rejects.toThrow("Scope unavailable for the current session");
 const file=await scoped(f,"manager",tx=>reserveFile(tx,{orgId:f.orgId,projectId:f.projectId,purpose:"submission",visibility:"shared",filename:"unpublished.txt",byteLength:"10",claimedMime:"text/plain",intent:randomUUID()}));
 await admin(async db=>{
   // Synthetic storage metadata for visibility testing only; the browser journey verifies real scanning.
   await db.query("update attachments set state='clean',verified_bytes=10,verified_mime='text/plain',sha256=decode(repeat('ab',32),'hex'),scan_result='clean',scanner_version='fixture',definitions_at=now(),scanned_at=now() where (org_id,id)=($1,$2)",[f.orgId,file.id]);
   await db.query("update memberships set role='finance' where (org_id,id)=($1,$2)",[f.orgId,f.identities.contributor.membershipId]);
   // Membership role changes revoke prior sessions. Establish a fresh test session.
   const identity=f.identities.contributor;
   identity.sessionId=randomUUID();
   await db.query("insert into auth_sessions(id,user_id,token,expires_at) values($1,$2,$3,now()+interval '1 day')",[identity.sessionId,identity.actorId,randomUUID()]);
   await db.query("insert into session_assurance(session_id,user_id,authenticated_at) values($1,$2,now())",[identity.sessionId,identity.actorId]);
 });
 const scope={orgId:f.orgId,projectId:f.projectId,attachmentId:file.id,portal:"agency" as const};
 expect((await scoped(f,"manager",tx=>fileStatus(tx,scope))).state).toBe("clean");
 expect(await scoped(f,"contributor",async tx=>(await tx.execute(sql`select ordyn_private.agency_role(${f.orgId}::uuid) as role`)).rows[0]?.role)).toBe("finance");
 await expect(scoped(f,"contributor",tx=>fileStatus(tx,scope))).rejects.toMatchObject({cause:{code:"42501"}});
});
