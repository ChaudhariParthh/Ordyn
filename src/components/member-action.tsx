"use client";

import { useState,useTransition,type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { manageMember } from "../server/team-actions";
import type { MemberRow } from "../server/db/team-contract";
import { Dialog,DialogTrigger,DialogContent,DialogTitle,DialogDescription } from "./ui/dialog";

export function MemberAction({member,orgId,op,disabled}:{
  member:MemberRow;orgId:string;op:"change_role"|"revoke"|"restore";disabled:boolean;
}) {
  const router=useRouter();
  const [open,setOpen]=useState(false);
  const [role,setRole]=useState<"admin"|"manager"|"contributor"|"finance">(member.role==="owner"?"admin":member.role);
  const [reason,setReason]=useState("");
  const [feedback,setFeedback]=useState<{ok:boolean;message:string}|null>(null);
  const [pending,startTransition]=useTransition();
  const removing=op==="revoke";
  const restoring=op==="restore";
  const needsReason=removing||restoring;
  function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFeedback(null);
    const key="ordyn.member:"+orgId+":"+member.id+":"+member.guard+":"+op;
    let intent=crypto.randomUUID();
    try {intent=sessionStorage.getItem(key)??intent;sessionStorage.setItem(key,intent);} catch { /* Optional browser storage. */ }
    startTransition(async()=>{
      const result=await manageMember({orgId,membershipId:member.id,guard:member.guard,intent,op,...(needsReason?{reason}:{role})})
        .catch(()=>({ok:false,message:"The request was interrupted. Refresh to check the membership."}));
      if(result.ok) {
        try {sessionStorage.removeItem(key);} catch { /* Optional browser storage. */ }
        if("sessionRevoked" in result&&result.sessionRevoked){router.replace("/login");router.refresh();return;}
        setOpen(false);
      }
      setFeedback(result);
    });
  }
  return <div className="min-w-0">
    <Dialog open={open} onOpenChange={next=>{
      if(pending)return;
      if(next){setRole(member.role==="owner"?"admin":member.role);setReason("");setFeedback(null);}
      setOpen(next);
    }}>
      <DialogTrigger asChild><button type="button" className="action whitespace-nowrap" disabled={disabled} aria-label={(restoring?"Restore ":removing?"Remove ":"Change role for ")+member.email}>{restoring?"Restore member":removing?"Remove member":"Change role"}</button></DialogTrigger>
      <DialogContent>
        <DialogTitle>{restoring?"Restore agency member":removing?"Remove agency member":"Change agency role"}</DialogTitle>
        <DialogDescription className="break-words">{member.email}. {restoring?"Restoration consumes an agency seat. Previous assignments remain revoked. A former owner returns as administrator.":removing?"Access and project assignments will be revoked and the agency seat released.":"The current role will change and existing sessions will be revoked."} Historical records will be preserved. Fresh MFA is required.</DialogDescription>
        <form onSubmit={submit} className="space-y-4">
          {needsReason?<label className="grid gap-2">{restoring?"Restoration reason":"Removal reason"}<textarea className="control w-full" value={reason} onChange={e=>setReason(e.target.value)} required maxLength={500} disabled={pending}/></label>
            :<label className="grid gap-2">New role<select className="control w-full" value={role} onChange={e=>setRole(e.target.value as typeof role)} disabled={pending}>
              {(["admin","manager","contributor","finance"] as const).map(value=><option key={value} value={value}>{value[0].toUpperCase()+value.slice(1)}</option>)}
            </select></label>}
          {member.is_self&&<p role="status">This change affects your own account. You will need to sign in again.</p>}
          {feedback&&!feedback.ok&&<p role="alert">{feedback.message}</p>}
          <div className="flex gap-2 flex-wrap">
            <button type="button" className="action whitespace-nowrap" disabled={pending} onClick={()=>setOpen(false)}>Cancel</button>
            <button type="submit" className="action solid whitespace-nowrap" disabled={pending||(!needsReason&&role===member.role)||(needsReason&&!reason.trim())}>{pending?"Saving...":restoring?"Confirm restoration":removing?"Confirm removal":"Confirm role change"}</button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
    {!open&&feedback&&<p className="mt-1 text-sm break-words" role={feedback.ok?"status":"alert"}>{feedback.message}</p>}
  </div>;
}
