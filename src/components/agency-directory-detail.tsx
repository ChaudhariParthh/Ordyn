"use client";
import {useState,type FormEvent} from "react";
import Link from "next/link";
import {useRouter} from "next/navigation";
import {updateDirectoryItem} from "../server/directory-actions";
import type {DirectoryDetail} from "../server/db/directory-contract";
import {Dialog,DialogTrigger,DialogContent,DialogTitle,DialogDescription} from "./ui/dialog";
export function AgencyDirectoryDetail({orgId,detail,canWrite}:{orgId:string;detail:DirectoryDetail;canWrite:boolean}){
 const router=useRouter(),project=detail.kind==="projects";
 const [message,setMessage]=useState<{ok:boolean;message:string}|null>(null),[saving,setSaving]=useState(false),[open,setOpen]=useState(false);
 const [intent,setIntent]=useState("");
 const [transitionIntent,setTransitionIntent]=useState("");
 async function submit(event:FormEvent<HTMLFormElement>,transition=false){
  event.preventDefault();setSaving(true);setMessage(null);
  const f=new FormData(event.currentTarget),value=(key:string)=>String(f.get(key)??"").trim()||null;
  const op=transition?(project?detail.status==="active"?"projects.pause":"projects.resume":detail.status==="active"?"clients.archive":"clients.restore"):project?"projects.updateMetadata":"clients.update";
  const input=transition?{reason:value("reason")}:project?{title:value("title"),description:value("description"),plannedStart:value("start"),plannedEnd:value("end"),...(f.has("currency")?{currency:value("currency")} :{}),...(f.has("manager")?{managerMembershipId:value("manager")}:{})}:{name:value("name"),businessEmail:value("email"),address:value("address"),externalReference:value("reference")};
  const key=(transition?transitionIntent:intent)||crypto.randomUUID();
  if(transition)setTransitionIntent(key);else setIntent(key);
  try {const result=await updateDirectoryItem({orgId,op,input,guard:detail.guard,id:detail.id,intent:key});setMessage(result);if(result.ok){setOpen(false);setIntent("");setTransitionIntent("");router.refresh();}}
  catch{setMessage({ok:false,message:"The update could not be confirmed. Retry to check its result."});}finally{setSaving(false);}
 }
 const edit=canWrite&&detail.canEdit&&(project?!["completed","archived"].includes(detail.status):detail.status==="active");
 const transition=canWrite&&detail.canEdit&&(project?["active","on_hold"].includes(detail.status):true);
 const transitionLabel=project?detail.status==="active"?"Pause project":"Resume project":detail.status==="active"?"Archive client":"Restore client";
 return <div className="space-y-4">
 <Link className="text-sm underline" href={"/agency/"+detail.kind+"?org="+orgId}>Back to {detail.kind}</Link>
 <div className="page-head"><div><h1 className="break-words">{detail.name}</h1><p className="capitalize">{detail.status.replaceAll("_"," ")}</p></div>
 {transition&&<Dialog open={open} onOpenChange={next=>{if(!saving){setOpen(next);setMessage(null);}}}><DialogTrigger className="action">{transitionLabel}</DialogTrigger><DialogContent><DialogTitle>{transitionLabel}</DialogTitle><DialogDescription>This change preserves the existing project and approval history.</DialogDescription><form onSubmit={e=>submit(e,true)} className="space-y-3"><label className="block">Reason<textarea className="control" name="reason" required maxLength={500}/></label>{message&&!message.ok&&<p role="alert">{message.message}</p>}<button type="submit" className="action solid" disabled={saving}>{saving?"Saving...":"Confirm"}</button></form></DialogContent></Dialog>}
 </div>
 {message&&!open&&<p role={message.ok?"status":"alert"}>{message.message}</p>}
 <section className="panel p-4 space-y-4"><h2 className="panel-heading">{project?"Project details":"Client details"}</h2>
 {!project&&<Link className="underline" href={"/agency/projects?org="+orgId+"&clientId="+detail.id}>View linked projects</Link>}
 {project&&<div className="flex flex-wrap gap-2"><Link className="action" href={"/agency/projects/"+detail.id+"/scope?org="+orgId}>Scope agreement</Link><Link className="action" href={"/agency/projects/"+detail.id+"/deliverables?org="+orgId}>Deliverables</Link></div>}
 {project&&<p>Client <Link className="underline" href={"/agency/clients/"+detail.clientId+"?org="+orgId}>{detail.client}</Link></p>}
 <form onSubmit={e=>submit(e)} className="grid gap-3 max-w-xl" key={detail.guard}>
 <fieldset disabled={!edit||saving} className="grid gap-3"><label>{project?"Project title":"Client name"}<input className="control" name={project?"title":"name"} required maxLength={200} defaultValue={detail.name}/></label>
 {project?<><label>Description<textarea className="control" name="description" defaultValue={detail.description??""} maxLength={5000}/></label>
 <label>Currency<select name="currency" className="control" defaultValue={detail.currency} disabled={detail.currencyLocked}>{[...new Set([detail.currency!,...detail.currencies])].map(value=><option key={value}>{value}</option>)}</select></label>
 {detail.currencyLocked&&<p className="text-sm">Currency is frozen by scope history.</p>}
 <label>Planned start<input className="control" type="date" name="start" defaultValue={detail.plannedStart??""}/></label><label>Planned end<input className="control" type="date" name="end" defaultValue={detail.plannedEnd??""}/></label>
 {detail.managers.length>0&&<label>Accountable manager<select className="control" name="manager" defaultValue={detail.managerId}>{detail.managers.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select></label>}
 </>:detail.canEdit&&<><label>Business email<input className="control" name="email" type="email" defaultValue={detail.businessEmail??""}/></label><label>Address<textarea className="control" name="address" defaultValue={detail.address??""} maxLength={1000}/></label><label>External reference<input className="control" name="reference" defaultValue={detail.externalReference??""} maxLength={200}/></label></>}
 </fieldset>{edit&&<button className="action solid justify-self-start" type="submit" disabled={saving}>{saving?"Saving...":"Save changes"}</button>}
 </form></section>
 </div>;
}
