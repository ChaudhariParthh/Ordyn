import {sql,type SQL} from "drizzle-orm";
import {z} from "zod";
import {readCursor,signCursor} from "./cursor";
import {scopeCommandSchema,scopeVersionSchema,scopeRefSchema,decisionSchema,type ScopeCommand,type ScopeDecision,type ScopeVersion,type ScopeOverview} from "./scope-contract";
type Executor={execute(query:SQL):PromiseLike<{rows:readonly Record<string,unknown>[]}>};
export async function scopeCommand(tx:Executor,raw:ScopeCommand){
 const p=scopeCommandSchema.parse(raw);let query:SQL;
 if(p.op==="create"||p.op==="save")query=sql`select ordyn_private.save_scope_draft(${p.orgId}::uuid,${p.projectId}::uuid,${p.op==="save"?p.scopeVersionId:null}::uuid,${p.op==="create"?p.basedOnScopeId??null:null}::uuid,${JSON.stringify(p.scope)}::jsonb,${p.op==="save"?p.guard:null},${p.intent}::uuid) as id`;
 else if(p.op==="publish")query=sql`select ordyn_private.publish_scope(${p.orgId}::uuid,${p.projectId}::uuid,${p.scopeVersionId}::uuid,${p.expectedDraftDigest},${p.supersedePendingReviewId}::uuid,${p.intent}::uuid) as id`;
 else query=sql`select ordyn_private.withdraw_scope(${p.orgId}::uuid,${p.projectId}::uuid,${p.reviewId}::uuid,${p.scopeVersionId}::uuid,${p.termsHash},${p.reason},${p.intent}::uuid) as id`;
 return z.uuid().parse((await tx.execute(query)).rows[0]?.id);
}
export async function decideScope(tx:Executor,raw:ScopeDecision){
 const p=decisionSchema.parse(raw);
 return z.uuid().parse((await tx.execute(sql`select ordyn_private.decide_scope(${p.orgId}::uuid,${p.projectId}::uuid,${p.reviewId}::uuid,${p.targetId}::uuid,${p.termsHash},${p.decision},${p.reason??null},${p.acknowledged??false},${p.acknowledgementText??null},${p.intent}::uuid) as id`)).rows[0]?.id);
}
export async function readScope(tx:Executor,org:string,project:string,id:string){
 return scopeVersionSchema.parse((await tx.execute(sql`select ordyn_private.read_scope_version(${org}::uuid,${project}::uuid,${id}::uuid) as result`)).rows[0]?.result);
}
const querySchema=z.object({after:z.string().max(2048).optional(),version:z.uuid().optional(),compare:z.uuid().optional()});
export async function readScopeOverview(tx:Executor,org:string,project:string,portal:"agency"|"client",actor:string,raw:unknown={}):Promise<ScopeOverview>{
 const q=querySchema.parse(raw),table=portal==="agency"?sql`scope_versions`:sql`client_scopes`,projectTable=portal==="agency"?sql`projects`:sql`client_projects`;
 const p=z.object({title:z.string(),status:z.string(),currency:z.string(),exponent:z.number(),effective:z.uuid().nullable()}).parse((await tx.execute(sql`select title,status,currency_code as currency,currency_exponent as exponent,effective_scope_id as effective from ${projectTable} where org_id=${org}::uuid and id=${project}::uuid`)).rows[0]);
 const role=portal==="agency"?String((await tx.execute(sql`select ordyn_private.agency_role(${org}::uuid) as role`)).rows[0]?.role):"client";
 const eligible=["owner","admin","manager"].includes(role);
 const visible=eligible?sql`true`:sql`status<>'draft'`;
 const scope=[actor,org,project,portal,"scope.history"],position=readCursor(scope,q.after);
 const records=z.array(scopeRefSchema).parse((await tx.execute(sql`select id,version_no as "versionNo",status,to_jsonb(published_at)#>>'{}' as "publishedAt",effective_no as "effectiveNo" from ${table} where org_id=${org}::uuid and project_id=${project}::uuid and ${visible} and (${position?.[1]??null}::uuid is null or (version_no,id)<(${position?.[0]??null}::int,${position?.[1]??null}::uuid)) order by version_no desc,id desc limit 51`)).rows);
 const history=records.slice(0,50),pendingId=(await tx.execute(sql`select id from ${table} where org_id=${org}::uuid and project_id=${project}::uuid and status='pending'`)).rows[0]?.id;
 const effective=p.effective?await readScope(tx,org,project,p.effective):null,pending=typeof pendingId==="string"?await readScope(tx,org,project,pendingId):null;
 const selected=q.version?await readScope(tx,org,project,q.version):effective??pending??(history[0]?await readScope(tx,org,project,history[0].id):null);
 const compare=q.compare&&selected?await readScope(tx,org,project,q.compare):null;
 return {projectName:p.title,projectCurrency:p.currency,projectExponent:p.exponent,canCreate:eligible&&!effective&&["draft","awaiting_scope"].includes(p.status),effective,pending,selected,history,next:records.length>50?signCursor(scope,[String(history[49].versionNo),history[49].id]):undefined,...(compare&&selected?{compare:{left:compare,right:selected,changes:compareScopes(compare,selected)}}:{})};
}
function compareScopes(left:ScopeVersion,right:ScopeVersion){
 const changes:{label:string;before:string;after:string}[]=[];
 function diff(label:string,a:unknown,b:unknown){const before=typeof a==="string"?a:JSON.stringify(a),after=typeof b==="string"?b:JSON.stringify(b);if(before!==after)changes.push({label,before,after});}
 for(const field of ["summary","inclusions","exclusions","dependencies","agreedStart","agreedEnd","totalNet"] as const)diff(field,left.document[field],right.document[field]);
 const ids=new Set([...left.document.deliverables.map(d=>d.deliverableId),...right.document.deliverables.map(d=>d.deliverableId)]);
 for(const id of ids){const a=left.document.deliverables.find(d=>d.deliverableId===id),b=right.document.deliverables.find(d=>d.deliverableId===id);if(!a||!b){diff("Deliverable",a?.name??"Absent",b?.name??"Absent");continue;}for(const field of ["position","name","description","acceptanceCriteria","inclusions","exclusions","dependencies","required","included","dueDate","revisionLimit","revisionUnlimited"] as const)diff((b.name||a.name)+" · "+field,a[field],b[field]);}
 return changes;
}
