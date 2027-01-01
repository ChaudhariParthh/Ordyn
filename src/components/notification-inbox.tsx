"use client";
import {useState} from "react";
import Link from "next/link";
import {useRouter} from "next/navigation";
import {Bell} from "lucide-react";
import {updateNotification} from "../server/notification-actions";
import type {NotificationData} from "../server/db/notifications";
export function NotificationInbox({orgId,portal,data}:{orgId:string;portal:"agency"|"client";data:NotificationData}){
 const router=useRouter();const [pending,setPending]=useState<string|null>(null),[feedback,setFeedback]=useState<{ok:boolean;message:string}|null>(null);
 async function mark(id?:string,read=true){setPending(id??"all");setFeedback(null);try{const result=await updateNotification({orgId,portal,id,read,...(!id?{before:data.before,projectId:data.query.projectId}:{})});setFeedback(result);if(result.ok)router.refresh();}catch{setFeedback({ok:false,message:"Update could not be confirmed."});}finally{setPending(null);}}
 const base="/"+portal+"/notifications";
 const url=new URLSearchParams({org:orgId,...(data.query.unread?{unread:data.query.unread}:{}),...(data.query.type?{type:data.query.type}:{}),...(data.query.projectId?{projectId:data.query.projectId}:{}),...(data.next?{after:data.next}:{})});
 return <div className="space-y-4"><div className="page-head"><div><h1>Notifications</h1><p>{data.unreadCount} unread</p></div><button className="action" onClick={()=>mark()} disabled={!!pending||!data.unreadCount}>{pending==="all"?"Updating...":"Mark all read"}</button></div>
 {feedback&&<p role={feedback.ok?"status":"alert"}>{feedback.message}</p>}
 <section className="panel p-4 space-y-3"><form action={base} method="get" className="flex flex-wrap items-end gap-2"><input type="hidden" name="org" value={orgId}/><label>Read state<select className="control" name="unread" defaultValue={data.query.unread??"all"}><option value="all">All</option><option value="yes">Unread</option></select></label><label>Type<select className="control" name="type" defaultValue={data.query.type??""}><option value="">All</option>{["invitation","review","decision","change","reminder","billing","retention","security"].map(t=><option key={t} value={t}>{t}</option>)}</select></label><button className="action" type="submit">Filter</button></form>
 {data.rows.length?data.rows.map(n=><div key={n.id} className="flex flex-wrap justify-between gap-3 border-t border-border pt-3"><div className="min-w-0"><p className="font-medium capitalize"><Bell className="inline size-4 mr-2" aria-hidden="true"/>{n.targetKind==="ownership_transfer"?"Ownership transfer":n.targetKind==="authority_expiry"?"Approver delegation expired":n.type} · {n.readAt?"Read":"Unread"}</p><p className="text-sm text-muted-foreground">{new Date(n.createdAt).toLocaleString()}</p>{n.path?<Link href={n.path} className="text-sm underline">Open record</Link>:<p className="text-sm">Record unavailable</p>}</div><button type="button" className="action" disabled={!!pending} onClick={()=>mark(n.id,!n.readAt)}>{pending===n.id?"Updating...":n.readAt?"Mark unread":"Mark read"}</button></div>):<p className="py-4">No notifications match these filters.</p>}
 {data.next&&<Link className="action" href={base+"?"+url}>Next page</Link>}</section></div>;
}
