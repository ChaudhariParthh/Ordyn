import {sql,type SQL} from "drizzle-orm";
import {z} from "zod";
import {readCursor,signCursor} from "./cursor";
import {directoryCreateSchema,directoryQuerySchema,directoryUpdateSchema,type DirectoryCreate,type DirectoryData,type DirectoryDetail,type DirectoryUpdate,participantCommandSchema,type ParticipantCommand,type ParticipantData,clientAccessCommandSchema,type ClientAccessCommand,participantPageSchema} from "./directory-contract";
type Executor={execute(statement:SQL):PromiseLike<{rows:readonly Record<string,unknown>[]}>};
const row=z.object({id:z.uuid(),name:z.string(),status:z.string(),client:z.string().optional(),currency:z.string().optional(),sort_name:z.string()});
const option=z.object({id:z.uuid(),name:z.string()});
export async function createDirectoryRecord(tx:Executor,raw:DirectoryCreate) {
  const command=directoryCreateSchema.parse(raw);
  const result=await tx.execute(sql`select ordyn_private.directory_create(${command.orgId}::uuid,${command.op},${JSON.stringify(command.input)}::jsonb,${command.intent}::uuid) as id`);
  return z.uuid().parse(result.rows[0]?.id);
}
export async function readDirectory(tx:Executor,org:string,kind:DirectoryData["kind"],raw:unknown={}):Promise<DirectoryData>{
  const query=directoryQuerySchema.parse(raw);
  const authority=(await tx.execute(sql`select ordyn_private.agency_role(${org}::uuid) as role,ordyn_private.context_actor() as actor`)).rows[0];
  const role=z.enum(["owner","admin","manager","contributor","finance"]).parse(authority?.role);
  if(kind==="clients"&&(query.clientId||query.assigneeId))throw Error("INVALID_FILTER");
  if(query.clientId&&!(await tx.execute(sql`select 1 from clients where org_id=${org}::uuid and id=${query.clientId}::uuid`)).rows.length)throw Error("INVALID_FILTER");
  if(query.assigneeId&&!(await tx.execute(sql`select 1 from memberships m where (m.org_id,m.id)=(${org}::uuid,${query.assigneeId}::uuid) union all select 1 from projects p where p.org_id=${org}::uuid and (p.manager_membership_id=${query.assigneeId}::uuid or exists(select 1 from project_agency_access a where (a.org_id,a.project_id)=(p.org_id,p.id) and a.membership_id=${query.assigneeId}::uuid and a.revoked_at is null)) limit 1`)).rows.length)throw Error("INVALID_FILTER");
  const scope=[authority.actor,org,kind,query.search??"",query.status??"",query.clientId??"",query.assigneeId??""];
  const position=readCursor(scope,query.after);
  const results=await tx.execute(kind==="clients"?sql`
    select id,name,status,lower(name) as sort_name from clients
    where org_id=${org}::uuid and position(lower(${query.search??""}) in lower(name))>0
    and (${query.status??null}::text is null or status=${query.status??null})
    and (${position?.[1]??null}::uuid is null or (lower(name),id)>(${position?.[0]??null},${position?.[1]??null}::uuid))
    order by lower(name),id limit 51`:sql`
    select p.id,p.title as name,p.status,c.name as client,p.currency_code as currency,lower(p.title) as sort_name
    from projects p join clients c on (p.org_id,p.client_id)=(c.org_id,c.id)
    where p.org_id=${org}::uuid and position(lower(${query.search??""}) in lower(p.title||' '||c.name))>0
    and (${query.status??null}::text is null or p.status=${query.status??null})
    and (${query.clientId??null}::uuid is null or p.client_id=${query.clientId??null}::uuid)
    and (${query.assigneeId??null}::uuid is null or p.manager_membership_id=${query.assigneeId??null}::uuid or exists(select 1 from project_agency_access a where (a.org_id,a.project_id)=(p.org_id,p.id) and a.membership_id=${query.assigneeId??null}::uuid and a.revoked_at is null))
    and (${position?.[1]??null}::uuid is null or (lower(p.title),p.id)>(${position?.[0]??null},${position?.[1]??null}::uuid))
    order by lower(p.title),p.id limit 51`);
  const records=z.array(row).parse(results.rows);
  const canChooseManager=["owner","admin"].includes(role);
  const canCreate=kind==="clients"?canChooseManager:canChooseManager||role==="manager";
  const clients=kind==="projects"&&canCreate?z.array(option).parse((await tx.execute(sql`
    select c.id,c.name from clients c where org_id=${org}::uuid and status='active' and
    (${canChooseManager} or exists(select 1 from projects p join memberships m on (p.org_id,p.manager_membership_id)=(m.org_id,m.id) where p.org_id=c.org_id and p.client_id=c.id and m.user_id=${authority.actor}))
    order by (c.id=${query.clientId??null}::uuid) desc nulls last,lower(c.name),c.id limit 200`)).rows):[];
  const managers=kind==="projects"&&canChooseManager?z.array(option).parse((await tx.execute(sql`
    select id,name from ordyn_private.agency_member_rows(${org}::uuid) where status='enabled' and role in ('owner','admin','manager')`)).rows):[];
  const currencies=kind==="projects"&&canCreate?z.array(z.object({code:z.string()})).parse((await tx.execute(sql`select code from currencies where enabled order by code`)).rows).map(c=>c.code):[];
  return {kind,query,rows:records.slice(0,50),next:records.length>50?signCursor(scope,[records[49].sort_name,records[49].id]):undefined,clients,managers,currencies,canCreate,canChooseManager};
}

export async function updateDirectoryRecord(tx:Executor,raw:DirectoryUpdate){
  const command=directoryUpdateSchema.parse(raw);
  const result=await tx.execute(sql`select ordyn_private.directory_update(${command.orgId}::uuid,${command.op},${command.id}::uuid,${JSON.stringify(command.input)}::jsonb,${command.guard},${command.intent}::uuid) as id`);
  return z.uuid().parse(result.rows[0]?.id);
}
const detailBase=z.object({id:z.uuid(),name:z.string(),status:z.string(),guard:z.string(),canEdit:z.boolean()});
export async function readDirectoryDetail(tx:Executor,org:string,kind:DirectoryData["kind"],id:string):Promise<DirectoryDetail>{
 const role=z.enum(["owner","admin","manager","contributor","finance"]).parse((await tx.execute(sql`select ordyn_private.agency_role(${org}::uuid) as role`)).rows[0]?.role);
 const all=["owner","admin"].includes(role);
 const manage=all||role==="manager";
 if(kind==="clients"){
  const result=await tx.execute(sql`select c.id,c.name,c.status,encode(sha256(convert_to(extract(epoch from c.updated_at)::text,'UTF8')),'hex') as guard,
   case when ${manage} then c.business_email end as "businessEmail",case when ${manage} then c.address end as address,case when ${manage} then c.external_reference end as "externalReference",
   (${all} or (${role==="manager"} and exists(select 1 from projects p join memberships m on (p.org_id,p.manager_membership_id)=(m.org_id,m.id) where p.org_id=c.org_id and p.client_id=c.id and m.user_id=ordyn_private.context_actor()))) as "canEdit"
   from clients c where (c.org_id,c.id)=(${org}::uuid,${id}::uuid)`);
  const detail=detailBase.extend({businessEmail:z.string().nullable(),address:z.string().nullable(),externalReference:z.string().nullable()}).parse(result.rows[0]);
  return {...detail,kind,managers:[],currencies:[]};
 }
 const result=await tx.execute(sql`select p.id,p.title as name,p.status,encode(sha256(convert_to(extract(epoch from p.updated_at)::text,'UTF8')),'hex') as guard,
  p.client_id as "clientId",c.name as client,p.description,p.currency_code as currency,(p.currency_locked_at is not null or exists(select 1 from scope_versions s where (s.org_id,s.project_id)=(p.org_id,p.id))) as "currencyLocked",
  p.planned_start::text as "plannedStart",p.planned_end::text as "plannedEnd",p.manager_membership_id as "managerId",${manage}::boolean as "canEdit"
  from projects p join clients c on (p.org_id,p.client_id)=(c.org_id,c.id) where (p.org_id,p.id)=(${org}::uuid,${id}::uuid)`);
 const detail=detailBase.extend({clientId:z.uuid(),client:z.string(),description:z.string().nullable(),currency:z.string(),currencyLocked:z.boolean(),plannedStart:z.string().nullable(),plannedEnd:z.string().nullable(),managerId:z.uuid()}).parse(result.rows[0]);
 const managers=all?z.array(option).parse((await tx.execute(sql`select id,name from ordyn_private.agency_member_rows(${org}::uuid) where status='enabled' and role in ('owner','admin','manager')`)).rows):[];
 const currencies=manage?z.array(z.object({code:z.string()})).parse((await tx.execute(sql`select code from currencies where enabled order by code`)).rows).map(c=>c.code):[];
 return {...detail,kind,managers,currencies};
}

export async function manageParticipant(tx:Executor,raw:ParticipantCommand){
 const command=participantCommandSchema.parse(raw);let query:SQL;
 if(command.op==="assignment")query=sql`select ordyn_private.project_assignment_command(${command.orgId}::uuid,${command.projectId}::uuid,${command.membershipId}::uuid,${command.assign},${command.reason??null},${command.intent}::uuid) as id`;
 else if(command.op==="authority")query=sql`select ordyn_private.authority_command(${command.orgId}::uuid,${command.projectId}::uuid,${command.designation},${command.accessId}::uuid,${command.expectedGrantId}::uuid,${command.reason},${command.expiresAt??null}::timestamptz,${command.intent}::uuid) as id`;
 else {
  const data=command.op==="contact.revoke"?{reason:command.reason}:{name:command.name,email:command.email};
  query=sql`select ordyn_private.contact_command(${command.orgId}::uuid,${command.clientId}::uuid,${command.op==="contact.add"?null:command.contactId}::uuid,${command.op.slice(8)},${JSON.stringify(data)}::jsonb,${command.op==="contact.update"?command.guard:null},${command.intent}::uuid) as id`;
 }
 return z.uuid().parse((await tx.execute(query)).rows[0]?.id);
}
export async function readParticipants(tx:Executor,org:string,detail:DirectoryDetail,raw:unknown={}):Promise<ParticipantData>{
 const page=participantPageSchema.parse(raw);
 const empty={page,members:[],contacts:[],access:[],invitations:[],grants:[]};
 if(!detail.canEdit)return empty;
 const actor=z.string().parse((await tx.execute(sql`select ordyn_private.context_actor() as actor`)).rows[0]?.actor);
 const contactScope=[actor,org,detail.id,"contact",page.contactSearch??""],accessScope=[actor,org,detail.id,"access",page.accessState??""],inviteScope=[actor,org,detail.id,"invitation"],grantScope=[actor,org,detail.id,"grant-history"];
 const cp=readCursor(contactScope,page.contactAfter),ap=readCursor(accessScope,page.accessAfter),ip=readCursor(inviteScope,page.inviteAfter),gp=readCursor(grantScope,page.grantAfter);
 const contactRecords=z.array(z.object({id:z.uuid(),name:z.string(),email:z.string(),status:z.string(),guard:z.string(),linked:z.boolean(),sort_name:z.string()})).parse((await tx.execute(sql`
  select c.id,c.name,c.email,c.status,encode(sha256(convert_to(extract(epoch from c.updated_at)::text,'UTF8')),'hex') as guard,(c.user_id is not null or exists(select 1 from project_client_access a where (a.org_id,a.client_id,a.contact_id)=(c.org_id,c.client_id,c.id))) as linked,lower(c.name) as sort_name
  from client_contacts c where (c.org_id,c.client_id)=(${org}::uuid,${detail.kind==="clients"?detail.id:detail.clientId}::uuid) and (${detail.kind==="clients"} or c.status<>'revoked') and position(lower(${page.contactSearch??""}) in lower(c.name||' '||c.email))>0
  and (${cp?.[1]??null}::uuid is null or (lower(c.name),c.id)>(${cp?.[0]??null},${cp?.[1]??null}::uuid)) order by lower(c.name),c.id limit 51`)).rows);
 const contacts=contactRecords.slice(0,50),nextContact=contactRecords.length>50?signCursor(contactScope,[contacts[49].sort_name,contacts[49].id]):undefined;
 if(detail.kind==="clients")return {...empty,contacts,nextContact};
 const members=z.array(z.object({id:z.uuid(),name:z.string(),role:z.string(),assigned:z.boolean(),accountable:z.boolean()})).parse((await tx.execute(sql`select * from ordyn_private.project_participants(${org}::uuid,${detail.id}::uuid)`)).rows);
 const accessRecords=z.array(z.object({id:z.uuid(),name:z.string(),role:z.string(),accepted:z.boolean(),revoked:z.boolean(),guard:z.string(),sort_date:z.string()})).parse((await tx.execute(sql`
  select a.id,c.name,a.role,a.accepted_at is not null as accepted,a.revoked_at is not null as revoked,encode(sha256(convert_to(extract(epoch from a.updated_at)::text,'UTF8')),'hex') as guard,to_jsonb(a.granted_at)#>>'{}' as sort_date from project_client_access a join client_contacts c on (a.org_id,a.client_id,a.contact_id)=(c.org_id,c.client_id,c.id) where (a.org_id,a.project_id)=(${org}::uuid,${detail.id}::uuid)
  and (${page.accessState??null}::text is null or case when a.revoked_at is not null then 'revoked' when a.accepted_at is not null then 'accepted' else 'pending' end=${page.accessState??null})
  and (${ap?.[1]??null}::uuid is null or (a.granted_at,a.id)<(${ap?.[0]??null}::timestamptz,${ap?.[1]??null}::uuid)) order by a.granted_at desc,a.id desc limit 51`)).rows);
 const access=accessRecords.slice(0,50),nextAccess=accessRecords.length>50?signCursor(accessScope,[access[49].sort_date,access[49].id]):undefined;
 const grantSchema=z.object({id:z.uuid(),accessId:z.uuid(),designation:z.string(),name:z.string(),expiry:z.string().nullable(),effectiveAt:z.string(),revokedAt:z.string().nullable(),reason:z.string().nullable(),current:z.boolean()});
 const grantRows=z.array(grantSchema).parse((await tx.execute(sql`with visible as (select g.id,g.access_id as "accessId",g.designation,c.name,to_jsonb(g.expires_at)#>>'{}' as expiry,to_jsonb(g.effective_at)#>>'{}' as "effectiveAt",to_jsonb(g.revoked_at)#>>'{}' as "revokedAt",g.reason,g.effective_at,(g.revoked_at is null and g.effective_at<=statement_timestamp() and (g.expires_at is null or g.expires_at>statement_timestamp())) as current from approver_grants g join project_client_access a on (g.org_id,g.project_id,g.access_id)=(a.org_id,a.project_id,a.id) join client_contacts c on (a.org_id,a.client_id,a.contact_id)=(c.org_id,c.client_id,c.id) where (g.org_id,g.project_id)=(${org}::uuid,${detail.id}::uuid))
 select * from visible where current or (${gp?.[1]??null}::uuid is null or (effective_at,id)<(${gp?.[0]??null}::timestamptz,${gp?.[1]??null}::uuid)) order by current desc,effective_at desc,id desc limit 53`)).rows);
 const oldGrants=grantRows.filter(g=>!g.current),grants=[...grantRows.filter(g=>g.current),...oldGrants.slice(0,50)];
 const nextGrant=oldGrants.length>50?signCursor(grantScope,[oldGrants[49].effectiveAt,oldGrants[49].id]):undefined;
 const inviteRecords=z.array(z.object({id:z.uuid(),name:z.string(),status:z.string(),expiresAt:z.string(),sort_date:z.string()})).parse((await tx.execute(sql`select i.id,c.name,case when i.status='pending' and i.expires_at<=statement_timestamp() then 'expired' else i.status end as status,to_jsonb(i.expires_at)#>>'{}' as "expiresAt",to_jsonb(i.created_at)#>>'{}' as sort_date from invitations i join project_client_access a on (i.org_id,i.project_id,i.project_client_access_id)=(a.org_id,a.project_id,a.id) join client_contacts c on (a.org_id,a.client_id,a.contact_id)=(c.org_id,c.client_id,c.id) where (i.org_id,i.project_id)=(${org}::uuid,${detail.id}::uuid) and i.kind='client' and i.status in ('pending','expired') and a.revoked_at is null and a.accepted_at is null and not exists(select 1 from invitations later where (later.org_id,later.project_id,later.project_client_access_id)=(i.org_id,i.project_id,i.project_client_access_id) and later.created_at>i.created_at)
 and (${ip?.[1]??null}::uuid is null or (i.created_at,i.id)<(${ip?.[0]??null}::timestamptz,${ip?.[1]??null}::uuid)) order by i.created_at desc,i.id desc limit 51`)).rows);
 const invitations=inviteRecords.slice(0,50),nextInvitation=inviteRecords.length>50?signCursor(inviteScope,[invitations[49].sort_date,invitations[49].id]):undefined;
 return {...empty,members,access,grants,contacts,invitations,nextContact,nextAccess,nextInvitation,nextGrant};
}

export async function commandClientAccess(tx:Executor,raw:ClientAccessCommand,digest:Buffer|null){
 const command=clientAccessCommandSchema.parse(raw);
 const result=await tx.execute(sql`select ordyn_private.project_client_command(${command.orgId}::uuid,${command.projectId}::uuid,${command.op},${command.targetId}::uuid,${"role" in command?command.role:null},${digest},${"reason" in command?command.reason:null},${"guard" in command?command.guard:null},${command.intent}::uuid) as result`);
 return z.object({id:z.uuid(),deliver:z.boolean(),email:z.email().optional()}).parse(result.rows[0]?.result);
}
