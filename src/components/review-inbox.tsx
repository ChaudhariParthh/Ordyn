"use client";
import {useState} from "react";
import Link from "next/link";
import {remindReview} from "../server/delivery-actions";
import type {ReviewsData} from "../server/db/reviews";
export function ReviewInbox({orgId,portal,data,canRemind}:{orgId:string;portal:"agency"|"client";data:ReviewsData;canRemind:boolean}){
 const base="/"+portal+"/approvals",href=(state:string,after?:string)=>base+"?"+new URLSearchParams({org:orgId,state,...(after?{after}:{})});
 const [message,setMessage]=useState<{ok:boolean;message:string}|null>(null),[busy,setBusy]=useState<string|null>(null);
 async function remind(projectId:string,reviewId:string){setBusy(reviewId);try{setMessage(await remindReview({orgId,projectId,reviewId,intent:crypto.randomUUID()}));}finally{setBusy(null);}}
 return <div className="space-y-4"><div className="page-head"><div><h1>Approvals</h1><p>Review decisions and published records.</p></div></div><nav aria-label="Review filter" className="flex flex-wrap gap-2"><Link aria-current={data.state==="pending"?"page":undefined} className={"action "+(data.state==="pending"?"solid":"")} href={href("pending")}>Pending</Link><Link aria-current={data.state==="history"?"page":undefined} className={"action "+(data.state==="history"?"solid":"")} href={href("history")}>History</Link></nav>
 {message&&<p role={message.ok?"status":"alert"}>{message.message}</p>}<section className="panel p-4 space-y-3">{data.items.map(row=>{
 const project="/"+portal+"/projects/"+row.projectId,record=row.kind==="scope"?project+"/scope/versions/"+row.targetId:row.kind==="submission"||row.kind==="correction"?project+"/deliverables/"+row.deliverableId+"/"+(row.kind==="submission"?"submissions":"corrections")+"/"+row.targetId:project;
 return <div key={row.id} className="flex flex-wrap justify-between gap-3 border-t border-border pt-3"><div><p className="font-medium">{row.projectName} · <span className="capitalize">{row.kind}</span></p><p className="text-sm capitalize">{row.state} · {new Date(row.publishedAt).toLocaleString()}</p>{row.expiresAt&&<p>Expires {new Date(row.expiresAt).toLocaleString()}</p>}</div><div className="flex flex-wrap items-start gap-2"><Link className="action" href={record+"?org="+orgId}>Open review</Link>{canRemind&&row.state==="pending"&&row.kind!=="quote"&&<button className="action" disabled={busy!==null} onClick={()=>void remind(row.projectId,row.id)}>{busy===row.id?"Queuing...":"Send reminder"}</button>}</div></div>;
 })}{!data.items.length&&<p>No {data.state==="pending"?"pending reviews":"closed reviews"} available.</p>}{data.next&&<Link className="action" href={href(data.state,data.next)}>Next reviews</Link>}</section></div>;
}
