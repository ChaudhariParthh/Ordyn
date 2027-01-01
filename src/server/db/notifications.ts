import {sql,type SQL} from "drizzle-orm";
import {z} from "zod";
import {readCursor,signCursor} from "./cursor";
const notificationType=z.enum(["invitation","review","decision","change","reminder","billing","retention","security"]);
const querySchema=z.object({unread:z.enum(["yes","all"]).optional(),type:notificationType.or(z.literal("")).optional().transform(v=>v||undefined),projectId:z.uuid().optional(),after:z.string().max(2048).optional()});
export const markSchema=z.object({orgId:z.uuid(),portal:z.enum(["agency","client"]),id:z.uuid().optional(),read:z.boolean(),before:z.iso.datetime({offset:true}).optional(),projectId:z.uuid().optional()}).strict().refine(x=>!!x.id||x.read);
const rowSchema=z.object({id:z.uuid(),type:notificationType,projectId:z.uuid().nullable(),targetKind:z.string(),createdAt:z.string(),readAt:z.string().nullable(),path:z.string().nullable()});
export type NotificationRow=z.infer<typeof rowSchema>;
export type NotificationData={rows:NotificationRow[];unreadCount:number;next?:string;query:z.infer<typeof querySchema>;before?:string};
type Executor={execute(statement:SQL):PromiseLike<{rows:readonly Record<string,unknown>[]}>};
export async function readNotificationInbox(tx:Executor,org:string,portal:"agency"|"client",actor:string,raw:unknown={}):Promise<NotificationData>{
 const q=querySchema.parse(raw),scope=[actor,org,portal,"inbox",q.unread??"all",q.type??"",q.projectId??""];
 const cursor=readCursor(scope,q.after),table=portal==="client"?sql`client_notifications`:sql`notifications`;
 const result=await tx.execute(sql`select id,type,project_id as "projectId",target_kind as "targetKind",to_jsonb(created_at)#>>'{}' as "createdAt",to_jsonb(read_at)#>>'{}' as "readAt",ordyn_private.notification_path(org_id,id) as path
 from ${table} where org_id=${org}::uuid and dismissed_at is null and (${q.unread==="yes"} is false or read_at is null)
 and (${q.type??null}::text is null or type=${q.type??null}) and (${q.projectId??null}::uuid is null or project_id=${q.projectId??null}::uuid)
 and (${cursor?.[1]??null}::uuid is null or (created_at,id)<(${cursor?.[0]??null}::timestamptz,${cursor?.[1]??null}::uuid)) order by created_at desc,id desc limit 51`);
 const all=z.array(rowSchema).parse(result.rows),rows=all.slice(0,50);
 const count=z.number().parse((await tx.execute(sql`select count(*)::int as count from ${table} where org_id=${org}::uuid and dismissed_at is null and read_at is null`)).rows[0]?.count);
 const before=z.string().parse((await tx.execute(sql`select to_jsonb(statement_timestamp())#>>'{}' as now`)).rows[0]?.now);
 return {rows,unreadCount:count,next:all.length>50?signCursor(scope,[rows[49].createdAt,rows[49].id]):undefined,query:q,before};
}
export async function markNotification(tx:Executor,input:z.infer<typeof markSchema>){
 const p=markSchema.parse(input);
 return z.number().parse((await tx.execute(sql`select ordyn_private.mark_notifications(${p.orgId}::uuid,${p.id??null}::uuid,${p.read},${p.before??null}::timestamptz,${p.projectId??null}::uuid) as count`)).rows[0]?.count);
}
