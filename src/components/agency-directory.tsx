"use client";
import {useState,type FormEvent} from "react";
import {useRouter} from "next/navigation";
import Link from "next/link";
import {Plus} from "lucide-react";
import {Dialog,DialogContent,DialogDescription,DialogTitle,DialogTrigger} from "./ui/dialog";
import {createDirectoryItem} from "../server/directory-actions";
import type {DirectoryData} from "../server/db/directory-contract";
const clientStatuses=["active","archived"];
const projectStatuses=["draft","awaiting_scope","active","on_hold","completed","archived"];
const label=(value:string)=>value.replaceAll("_"," ");
export function AgencyDirectory({orgId,data,canWrite,intent,scopeMode=false}:{orgId:string;data:DirectoryData;canWrite:boolean;intent:string;scopeMode?:boolean}){
  const router=useRouter();
  const [open,setOpen]=useState(false),[pending,setPending]=useState(false),[message,setMessage]=useState(""),[success,setSuccess]=useState(false),[newClient,setNewClient]=useState(data.clients.length===0);
  const [operation,setOperation]=useState(intent);
  const project=data.kind==="projects";
  const [selectedClient,setSelectedClient]=useState(data.query.clientId??"");
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();setPending(true);setMessage("");setSuccess(false);
    const fields=new FormData(event.currentTarget);
    const value=(name:string)=>String(fields.get(name)??"").trim()||undefined;
    const client={name:value("name"),businessEmail:value("email"),address:value("address"),externalReference:value("reference")};
    const input=project?{title:value("title"),description:value("description"),currency:value("currency"),plannedStart:value("start"),plannedEnd:value("end"),managerMembershipId:value("manager"),...(newClient?{newClient:client}:{clientId:selectedClient})}:client;
    try{
      const result=await createDirectoryItem({orgId,intent:operation,op:project?"projects.create":"clients.create",input});
      setMessage(result.message);setSuccess(result.ok);
      if(result.ok){setOpen(false);setOperation(crypto.randomUUID());router.refresh();}
    }catch{setMessage("The request could not be confirmed. Retry to check its result.");}
    finally{setPending(false);}
  }
  const base="/agency/"+(scopeMode?"scope-agreements":data.kind);
  const link=(next?:string)=>base+"?"+new URLSearchParams({org:orgId,...(data.query.search?{search:data.query.search}:{}),...(data.query.status?{status:data.query.status}:{}),...(data.query.clientId?{clientId:data.query.clientId}:{}),...(data.query.assigneeId?{assigneeId:data.query.assigneeId}:{}),...(next?{after:next}:{})});
  return <div className="space-y-5">
    <div className="page-head"><div><h1>{scopeMode?"Scope agreements":project?"Projects":"Clients"}</h1><p>{scopeMode?"Open the scope agreement for an authorized project.":project?"Manage assigned projects and their scope commitments.":"Manage authorized client business records."}</p></div>
      {!scopeMode&&data.canCreate&&<Dialog open={open} onOpenChange={next=>{if(!pending){setOpen(next);setMessage("");setSuccess(false);}}}>
        <DialogTrigger className="action solid" disabled={!canWrite}><Plus/>{project?"New Project":"New Client"}</DialogTrigger>
        <DialogContent className="max-h-[90svh] overflow-y-auto">
          <DialogTitle>{project?"Create project":"Create client"}</DialogTitle><DialogDescription>{project?"Set up a draft project. Client approval is required before scope is agreed.":"Create a client business record. Project access is granted separately."}</DialogDescription>
          <form onSubmit={submit} className="space-y-3">
            {project&&<><label className="block">Project title<input className="control" name="title" required maxLength={200}/></label>
              <label className="block">Description<textarea className="control" name="description" maxLength={5000}/></label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={newClient} onChange={e=>setNewClient(e.target.checked)}/>Create a new client</label>
              {!newClient&&<label className="block">Client<select className="control" required value={selectedClient} onChange={e=>setSelectedClient(e.target.value)}><option value="">Select a client</option>{data.clients.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
            </>}
            {(!project||newClient)&&<><label className="block">Client name<input className="control" name="name" required maxLength={200}/></label><label className="block">Business email<input className="control" name="email" type="email" maxLength={254}/></label><label className="block">Address<textarea className="control" name="address" maxLength={1000}/></label>{!project&&<label className="block">External reference<input className="control" name="reference" maxLength={200}/></label>}</>}
            {project&&<><label className="block">Currency<select className="control" name="currency" required defaultValue=""><option value="">Select currency</option>{data.currencies.map(c=><option key={c}>{c}</option>)}</select></label>
              <label className="block">Planned start<input className="control" type="date" name="start"/></label><label className="block">Planned end<input className="control" type="date" name="end"/></label>
              {data.canChooseManager&&<label className="block">Accountable manager<select className="control" name="manager"><option value="">Me</option>{data.managers.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select></label>}</>}
            {message&&!success&&<p role="alert">{message}</p>}<button className="action solid" disabled={pending} type="submit">{pending?"Saving...":project?"Create project":"Create client"}</button>
          </form>
        </DialogContent>
      </Dialog>}
    </div>
    {!scopeMode&&data.canCreate&&!canWrite&&<p role="status">Creation is unavailable under the current subscription policy.</p>}
    {success&&<p role="status">{message}</p>}
    <section className="panel p-4 space-y-4"><form method="get" action={base} key={JSON.stringify(data.query)} className="flex flex-wrap items-end gap-3"><input type="hidden" name="org" value={orgId}/><label>Search<input className="control" name="search" type="search" defaultValue={data.query.search} maxLength={200}/></label><label>Status<select className="control" name="status" defaultValue={data.query.status??""}><option value="">All</option>{(project?projectStatuses:clientStatuses).map(status=><option key={status} value={status}>{label(status)}</option>)}</select></label>{project&&data.clients.length>0&&<label>Client<select className="control" name="clientId" defaultValue={data.query.clientId??""}><option value="">All</option>{data.clients.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}{project&&data.managers.length>0&&<label>Manager<select className="control" name="assigneeId" defaultValue={data.query.assigneeId??""}><option value="">All</option>{data.managers.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select></label>}<button className="action" type="submit">Filter</button><Link className="action" href={base+"?org="+orgId}>Clear filters</Link></form>
      <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b border-border"><th scope="col" className="p-3">{project?"Project":"Client"}</th>{project&&<><th scope="col" className="p-3">Client</th><th scope="col" className="p-3">Currency</th></>}<th scope="col" className="p-3">Status</th></tr></thead><tbody>{data.rows.map(r=><tr key={r.id} className="border-b border-border"><td className="p-3 font-medium"><Link className="hover:underline" href={(scopeMode?"/agency/projects/"+r.id+"/scope":base+"/"+r.id)+"?org="+orgId}>{r.name}</Link></td>{project&&<><td className="p-3">{r.client}</td><td className="p-3">{r.currency}</td></>}<td className="p-3"><span className="state capitalize" data-status={r.status}>{label(r.status)}</span></td></tr>)}{!data.rows.length&&<tr><td colSpan={project?4:2} className="p-4 text-muted-foreground">No {data.kind} match these filters.</td></tr>}</tbody></table></div>
      {data.next&&<Link className="action" href={link(data.next)}>Next page</Link>}
    </section>
  </div>;
}
