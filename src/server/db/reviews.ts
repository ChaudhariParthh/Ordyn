import {sql,type SQL} from "drizzle-orm";
import {z} from "zod";
import {readCursor,signCursor} from "./cursor";
type Executor={execute(query:SQL):PromiseLike<{rows:readonly Record<string,unknown>[]}>};
const rowSchema=z.object({id:z.uuid(),projectId:z.uuid(),projectName:z.string(),kind:z.enum(["scope","submission","correction","quote"]),state:z.string(),targetId:z.uuid(),deliverableId:z.uuid().nullable(),publishedAt:z.string(),expiresAt:z.string().nullable()});
export async function readReviews(tx:Executor,orgId:string,actor:string,portal:"agency"|"client",raw:unknown){
 const query=z.object({state:z.enum(["pending","history"]).optional(),after:z.string().max(2048).optional()}).parse(raw);
 const filter=query.state??"pending",scope=[actor,orgId,portal,"reviews",filter],page=readCursor(scope,query.after);
 const reviews=portal==="agency"?sql`review_requests`:sql`client_reviews`,projects=portal==="agency"?sql`projects`:sql`client_projects`,submissions=portal==="agency"?sql`submissions`:sql`client_submissions`,corrections=portal==="agency"?sql`correction_authorizations`:sql`client_corrections`;
 const rows=z.array(rowSchema).parse((await tx.execute(sql`select r.id,r.project_id as "projectId",p.title as "projectName",r.kind,r.state,coalesce(r.scope_version_id,r.submission_id,r.correction_id,r.quote_version_id) as "targetId",coalesce(s.deliverable_id,c.deliverable_id) as "deliverableId",to_jsonb(r.published_at)#>>'{}' as "publishedAt",to_jsonb(r.expires_at)#>>'{}' as "expiresAt"
 from ${reviews} r join ${projects} p on (p.org_id,p.id)=(r.org_id,r.project_id)
 left join ${submissions} s on (s.org_id,s.project_id,s.id)=(r.org_id,r.project_id,r.submission_id)
 left join ${corrections} c on (c.org_id,c.project_id,c.id)=(r.org_id,r.project_id,r.correction_id)
 where r.org_id=${orgId}::uuid and (r.state='pending')=(${filter}='pending') and (${page?.[1]??null}::uuid is null or (r.published_at,r.id)<(${page?.[0]??null}::timestamptz,${page?.[1]??null}::uuid)) order by r.published_at desc,r.id desc limit 51`)).rows);
 const items=rows.slice(0,50);return {items,state:filter,next:rows.length>50?signCursor(scope,[items[49].publishedAt,items[49].id]):undefined};
}
export type ReviewsData=Awaited<ReturnType<typeof readReviews>>;
