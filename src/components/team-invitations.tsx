"use client";
import Link from "next/link";
import { useState,useTransition,type FormEvent } from "react";
import { MemberAction } from "./member-action";
import { manageInvitation } from "../server/team-actions";
import type { TeamData,InvitationCommand } from "../server/db/team-contract";

export function TeamInvitations({orgId,team,canInvite,canRemove}:{orgId:string;team:TeamData;canInvite:boolean;canRemove:boolean}) {
  const [email,setEmail]=useState("");
  const [role,setRole]=useState<"admin"|"manager"|"contributor"|"finance">("contributor");
  const [feedback,setFeedback]=useState<{ok:boolean;message:string}|null>(null);
  const [pending,startTransition]=useTransition();
  const ownerCount=team.ownerCount;
  function pageLink(key:"memberAfter"|"inviteAfter",cursor:string){
    const params=new URLSearchParams({org:orgId});
    for(const [name,value] of Object.entries({...team.query,[key]:cursor}))if(value)params.set(name,value);
    return "/agency/settings/team?"+params.toString();
  }
  function run(operation: Omit<Extract<InvitationCommand,{op:"invite"}>,"orgId"|"intent">|Omit<Extract<InvitationCommand,{op:"resend"}>,"orgId"|"intent">|Omit<Extract<InvitationCommand,{op:"revoke"}>,"orgId"|"intent">) {
    setFeedback(null);
    const key="ordyn.team:"+orgId+":"+operation.op+":"+("invitationId" in operation?operation.invitationId:"new");
    let intent=crypto.randomUUID();
    try { intent=sessionStorage.getItem(key)??intent; sessionStorage.setItem(key,intent); } catch { /* Optional browser storage. */ }
    startTransition(async()=>{
      const result=await manageInvitation({...operation,orgId,intent}).catch(()=>({ok:false,message:"The request was interrupted. Refresh to check the invitation."}));
      if(result.ok) {
        try {sessionStorage.removeItem(key);} catch { /* Optional browser storage. */ }
        if(operation.op==="invite") setEmail("");
      }
      setFeedback(result);
    });
  }
  function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    run({op:"invite",email,role});
  }
  return <div className="space-y-5">
    <div className="page-head"><div><h1>Team and invitations</h1><p>Manage agency invitations and membership access.</p></div></div>
    {!canInvite&&<p role="status" className="panel p-4">New invitations are unavailable while access is restricted.</p>}
    <form className="panel p-5 space-y-4" onSubmit={submit}>
      <h2>Invite a team member</h2>
      <p>Pending agency invitations reserve one seat. Links expire after 24 hours and require the matching verified email.</p>
      <fieldset disabled={pending||!canInvite} className="grid gap-4 sm:grid-cols-2 min-w-0">
        <label className="grid gap-2">Email address<input className="control w-full" type="email" required maxLength={254} value={email} onChange={e=>setEmail(e.target.value)}/></label>
        <label className="grid gap-2">Agency role<select className="control w-full" value={role} onChange={e=>setRole(e.target.value as typeof role)}>
          {(["contributor","manager","finance","admin"] as const).map(value=><option value={value} key={value}>{value[0].toUpperCase()+value.slice(1)}</option>)}
        </select></label>
      </fieldset>
      <button className="action solid whitespace-nowrap" disabled={pending||!canInvite} type="submit">{pending?"Working...":"Send invitation"}</button>
    </form>
    {feedback&&<p className="panel p-4" role={feedback.ok?"status":"alert"}>{feedback.message}</p>}
    <form key={JSON.stringify(team.query)} method="get" action="/agency/settings/team" className="panel p-5 space-y-3">
      <h2>Filter team and invitation history</h2>
      <input type="hidden" name="org" value={orgId}/>
      <div className="grid gap-3 sm:grid-cols-2">
        <label>Member search<input className="control w-full" name="memberSearch" defaultValue={team.query.memberSearch}/></label>
        <label>Member role<select className="control w-full" name="memberRole" defaultValue={team.query.memberRole}><option value="">All roles</option>{["owner","admin","manager","contributor","finance"].map(value=><option key={value}>{value}</option>)}</select></label>
        <label>Member status<select className="control w-full" name="memberStatus" defaultValue={team.query.memberStatus}><option value="">All statuses</option><option>enabled</option><option>revoked</option></select></label>
        <label>Invitation search<input className="control w-full" name="inviteSearch" defaultValue={team.query.inviteSearch}/></label>
        <label>Invitation status<select className="control w-full" name="inviteStatus" defaultValue={team.query.inviteStatus}><option value="">All statuses</option>{["pending","accepted","revoked","expired"].map(value=><option key={value}>{value}</option>)}</select></label>
      </div>
      <button className="action solid" type="submit">Apply filters</button> <Link className="action" href={"/agency/settings/team?org="+orgId}>Clear filters</Link>
    </form>
    <section className="panel p-5 space-y-3">
      <h2>Agency members</h2>
      {!team.members.length&&<p>No members to display.</p>}
      {team.members.map(member=><div key={member.id} className="grid gap-2 border-b border-border py-3 sm:grid-cols-2">
        <div className="min-w-0 break-words"><strong>{member.name}</strong><p>{member.email}</p></div>
        <div className="space-y-2"><p className="capitalize">{member.role} · {member.status}</p>
          {member.status==="enabled"&&(team.actorRole==="owner"||member.role!=="owner")&&
            <div className="flex flex-wrap gap-2">
              <MemberAction key="change" member={member} orgId={orgId} op="change_role" disabled={!canInvite||(member.role==="owner"&&ownerCount<=1)}/>
              <MemberAction key="remove" member={member} orgId={orgId} op="revoke" disabled={!canRemove||(member.role==="owner"&&ownerCount<=1)}/>
            </div>}
          {member.status==="revoked"&&(team.actorRole==="owner"||member.role!=="owner")&&<MemberAction member={member} orgId={orgId} op="restore" disabled={!canInvite}/>}
        </div>
      </div>)}
      {team.nextMembers&&<Link className="action" href={pageLink("memberAfter",team.nextMembers)}>Next members</Link>}
      <p>Use ownership offers for transferring ownership. An organization must retain an enabled owner.</p>
    </section>
    <section className="panel p-5 space-y-3">
      <h2>Agency invitations</h2>
      {!team.invitations.length&&<p>No invitations yet.</p>}
      {team.invitations.map(invite=><div key={invite.id} className="grid gap-2 border-b border-border py-3 lg:grid-cols-2">
        <div className="min-w-0 break-words"><strong>{invite.email}</strong><p className="capitalize">{invite.role} · {invite.status}</p><p>Expires {new Date(invite.expiresAt).toLocaleString("en-GB",{timeZone:"UTC"})} UTC</p></div>
        <div className="flex flex-wrap gap-2 items-center">
          {["pending","expired"].includes(invite.status)&&invite.role!=="owner"&&<button type="button" className="action whitespace-nowrap" disabled={pending||!canInvite} onClick={()=>run({op:"resend",invitationId:invite.id})} aria-label={"Resend invitation to "+invite.email}>Resend</button>}
          {invite.status==="pending"&&invite.role!=="owner"&&<button type="button" className="action whitespace-nowrap" disabled={pending} onClick={()=>run({op:"revoke",invitationId:invite.id})} aria-label={"Revoke invitation to "+invite.email}>Revoke</button>}
        </div>
      </div>)}
      {team.nextInvitations&&<Link className="action" href={pageLink("inviteAfter",team.nextInvitations)}>Next invitations</Link>}
      <p>Resending issues a replacement link and invalidates the earlier link.</p>
    </section>
  </div>;
}
