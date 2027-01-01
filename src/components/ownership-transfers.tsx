"use client";

import {useRef,useState,useTransition,type FormEvent} from "react";
import {useRouter} from "next/navigation";
import Link from "next/link";
import {manageOwnership} from "../server/ownership-actions";
import type {MemberRow} from "../server/db/team-contract";
import type {TransferOffer,TransferCommand} from "../server/db/ownership-contract";
import {Dialog,DialogContent,DialogDescription,DialogTitle} from "./ui/dialog";

type Operation=Omit<Extract<TransferCommand,{op:"initiate"}>,"orgId"|"intent">|Omit<Extract<TransferCommand,{op:"accept"}>,"orgId"|"intent">|Omit<Extract<TransferCommand,{op:"cancel"}>,"orgId"|"intent">;

export function OwnershipTransfers({orgId,offers,members,owner,canTransfer,canCancel}:{
  orgId:string;offers:TransferOffer[];members:MemberRow[];owner:boolean;canTransfer:boolean;canCancel:boolean;
}) {
  const router=useRouter();
  const [recipient,setRecipient]=useState("");
  const [operation,setOperation]=useState<Operation|null>(null);
  const [feedback,setFeedback]=useState<{ok:boolean;message:string}|null>(null);
  const [pending,startTransition]=useTransition();
  const trigger=useRef<HTMLButtonElement|null>(null);
  const heading=useRef<HTMLHeadingElement|null>(null);
  const eligible=members.filter(member=>member.status==="enabled"&&member.role!=="owner"&&!member.is_self);
  const hasPending=offers.some(offer=>offer.status==="pending");
  function openDialog(value:Operation,button:HTMLButtonElement){
    trigger.current=button;setFeedback(null);setOperation(value);
  }
  function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!operation)return;
    const key="ordyn.ownership:"+orgId+":"+operation.op+":"+("transferId" in operation?operation.transferId:operation.toMembershipId);
    let intent=crypto.randomUUID();
    try{intent=sessionStorage.getItem(key)??intent;sessionStorage.setItem(key,intent);}catch{/* Optional browser storage. */}
    setFeedback(null);
    startTransition(async()=>{
      const result=await manageOwnership({...operation,orgId,intent}).catch(()=>({ok:false,message:"The response was interrupted. Refresh to check the current offer."}));
      if(result.ok){
        try{sessionStorage.removeItem(key);}catch{/* Optional browser storage. */}
        if("sessionRevoked" in result&&result.sessionRevoked){router.replace("/login");router.refresh();return;}
        setOperation(null);
        setRecipient("");
      }
      setFeedback(result);
    });
  }
  return <section className="panel p-5 space-y-4">
    <h2 ref={heading} tabIndex={-1}>Ownership transfers</h2>
    <p>Offers expire after 24 hours. The existing owner retains ownership until the intended member accepts with fresh MFA. On acceptance, the former owner becomes an administrator. No additional agency seat is used.</p>
    <Link className="underline" href="/account">Account security and MFA</Link>
    <Dialog open={operation!==null} onOpenChange={open=>{if(!open&&!pending){setOperation(null);setFeedback(null);}}}>
      {owner&&<div className="space-y-3">
        <label className="grid gap-2">New owner
          <select className="control w-full" value={recipient} onChange={event=>setRecipient(event.target.value)} disabled={!canTransfer||hasPending||pending}>
            <option value="">Select an enabled agency member</option>
            {eligible.map(member=><option key={member.id} value={member.id}>{member.name} ({member.email})</option>)}
          </select>
        </label>
        <button type="button" aria-haspopup="dialog" className="action solid whitespace-nowrap" disabled={!recipient||!canTransfer||hasPending||pending} onClick={event=>openDialog({op:"initiate",toMembershipId:recipient},event.currentTarget)}>Offer ownership</button>
        {hasPending&&<p>An ownership offer is already pending.</p>}
        {!eligible.length&&<p>No eligible agency members are available.</p>}
      </div>}
      {!offers.length&&<p>No ownership offers.</p>}
      {offers.map(offer=><div key={offer.id} className="grid gap-3 border-t border-border pt-3 sm:grid-cols-2">
        <div className="break-words min-w-0"><strong>{offer.fromName} → {offer.toName}</strong><p className="capitalize">{offer.status}</p><p>Expires {new Date(offer.expiresAt).toLocaleString("en-GB",{timeZone:"UTC"})} UTC</p></div>
        <div className="flex flex-wrap gap-2 items-center">
          {offer.status==="pending"&&offer.isRecipient&&<button type="button" aria-haspopup="dialog" className="action solid whitespace-nowrap" disabled={!canTransfer||pending} onClick={event=>openDialog({op:"accept",transferId:offer.id},event.currentTarget)}>Accept ownership</button>}
          {offer.status==="pending"&&owner&&<button type="button" aria-haspopup="dialog" className="action whitespace-nowrap" disabled={!canCancel||pending} onClick={event=>openDialog({op:"cancel",transferId:offer.id},event.currentTarget)}>Cancel offer</button>}
        </div>
      </div>)}
      <DialogContent onCloseAutoFocus={event=>{event.preventDefault();if(trigger.current?.isConnected&&!trigger.current.disabled)trigger.current.focus();else heading.current?.focus();}}> 
        <DialogTitle>{operation?.op==="accept"?"Accept organization ownership":operation?.op==="cancel"?"Cancel ownership offer":"Offer organization ownership"}</DialogTitle>
        <DialogDescription>{operation?.op==="accept"?"You will become owner and the current owner will become an administrator. Both sessions will be revoked. You must sign in again with MFA.":operation?.op==="cancel"?"The pending offer will be revoked and the current owner will retain ownership.":"The selected member has 24 hours to accept. Your role remains owner until acceptance. Fresh MFA is required."}</DialogDescription>
        <form className="space-y-4" onSubmit={submit}>
          {feedback&&!feedback.ok&&<p role="alert">{feedback.message}</p>}
          <div className="flex flex-wrap gap-2">
            <button className="action" type="button" disabled={pending} onClick={()=>{setOperation(null);setFeedback(null);}}>Back</button>
            <button className="action solid whitespace-nowrap" disabled={!operation||pending} type="submit">{pending?"Working...":operation?.op==="accept"?"Confirm acceptance":operation?.op==="cancel"?"Confirm cancellation":"Confirm offer"}</button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
    {!operation&&feedback&&<p role={feedback.ok?"status":"alert"}>{feedback.message}</p>}
  </section>;
}
