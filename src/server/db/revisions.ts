import {sql,type SQL} from "drizzle-orm";
import {z} from "zod";
import {feedbackCommandSchema,revisionCommandSchema,revisionSchema,feedbackSchema,type FeedbackCommand,type RevisionCommand} from "./revision-contract";
import {readCursor,signCursor} from "./cursor";
type Executor={execute(query:SQL):PromiseLike<{rows:readonly Record<string,unknown>[]}>};
export async function addFeedback(tx:Executor,raw:FeedbackCommand){
 const {orgId,projectId,intent,...input}=feedbackCommandSchema.parse(raw);
 return z.uuid().parse((await tx.execute(sql`select ordyn_private.add_feedback(${orgId}::uuid,${projectId}::uuid,${JSON.stringify(input)}::jsonb,${intent}::uuid) as id`)).rows[0]?.id);
}
export async function revisionCommand(tx:Executor,raw:RevisionCommand){
 const {orgId,projectId,intent,op,...input}=revisionCommandSchema.parse(raw);
 return z.uuid().parse((await tx.execute(sql`select ordyn_private.revision_command(${orgId}::uuid,${projectId}::uuid,${op},${JSON.stringify(input)}::jsonb,${intent}::uuid) as id`)).rows[0]?.id);
}
export async function readRevision(tx:Executor,orgId:string,projectId:string,roundId:string){
 return revisionSchema.parse((await tx.execute(sql`select ordyn_private.read_revision(${orgId}::uuid,${projectId}::uuid,${roundId}::uuid) as result`)).rows[0]?.result);
}
export async function readFeedback(tx:Executor,orgId:string,projectId:string,reviewId:string,portal:"agency"|"client",actor:string,after?:string){
 const scope=[actor,orgId,projectId,reviewId,portal,"feedback"],cursor=readCursor(scope,after);
 const table=portal==="agency"?sql`feedback`:sql`client_feedback`;
 const visibility=portal==="agency"?sql`visibility`:sql`'shared' as visibility`;
 const rows=z.array(feedbackSchema).parse((await tx.execute(sql`select id,parent_feedback_id as "parentId",kind,body,${visibility},author_name as "authorName",author_role as "authorRole",to_jsonb(created_at)#>>'{}' as "createdAt" from ${table}
 where (org_id,project_id,review_id)=(${orgId}::uuid,${projectId}::uuid,${reviewId}::uuid) and (${cursor?.[1]??null}::uuid is null or (created_at,id)<(${cursor?.[0]??null}::timestamptz,${cursor?.[1]??null}::uuid)) order by created_at desc,id desc limit 51`)).rows);
 const items=rows.slice(0,50);return {items,next:rows.length>50?signCursor(scope,[items[49].createdAt,items[49].id]):undefined};
}
