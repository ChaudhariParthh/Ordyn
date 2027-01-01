"use client";
import {useRef,useState,useSyncExternalStore,type FormEvent} from "react";
import Link from "next/link";
import {useRouter} from "next/navigation";
import {deliveryAction} from "../server/delivery-actions";
import {reserveUpload,requestDownload,cancelUpload} from "../server/file-actions";
import type {DeliveryOverview} from "../server/db/deliverables";
import type {SubmissionAsset,SubmissionVersion} from "../server/db/submission-contract";
import type {Correction} from "../server/db/correction-contract";
import type {RevisionItem,RevisionRound,Feedback} from "../server/db/revision-contract";
import {Dialog,DialogContent,DialogDescription,DialogTitle} from "./ui/dialog";

type Result={ok:true;id:string;message:string}|{ok:false;message:string};
type Operation="submission"|"submissionDecision"|"correction"|"correctionDecision"|"feedback"|"revision";
type Run=(kind:Operation,input:Record<string,unknown>,destination?:(id:string)=>string)=>Promise<Result>;
const display=(s:string)=>s.replaceAll("_"," ");
const value=(form:FormData,name:string)=>String(form.get(name)??"");
function text(form:FormData,name:string){return value(form,name).trim()||undefined;}
function Receipt({receipt}:{receipt:SubmissionVersion["receipt"]}){
 return receipt&&<div className="border-t border-border pt-3 space-y-2"><h3 className="font-semibold">Decision receipt</h3><p className="capitalize">{display(receipt.outcome)} · {receipt.actorName} · {new Date(receipt.decidedAt).toLocaleString()}</p><p className="break-words">{receipt.reason||receipt.acknowledgementText}</p></div>;
}
function SubmissionEditor({orgId,projectId,selected,version,run,href,busy}:{orgId:string;projectId:string;selected:NonNullable<DeliveryOverview["selected"]>;version?:SubmissionVersion;run:Run;href:(id:string)=>string;busy:boolean}){
 const router=useRouter();
 const [assets,setAssets]=useState<SubmissionAsset[]>(()=>version?.document.assets.map(a=>a.attachmentId?{attachmentId:a.attachmentId,label:a.label}:{externalUrl:a.externalUrl!,label:a.label})??[]);
 const [notes,setNotes]=useState(version?.document.notes??""),[uploading,setUploading]=useState(false),[message,setMessage]=useState<{ok:boolean;message:string}|null>(null);
 const [newLink,setNewLink]=useState(""),[newLabel,setNewLabel]=useState("");
 const uploadIntent=useRef("");
 const hydrated=useSyncExternalStore(()=>()=>{},()=>true,()=>false);
 async function save(event:FormEvent){event.preventDefault();await run("submission",version?{op:"save",submissionId:version.document.id,guard:version.guard,notes,assets}:{op:"create",deliverableId:selected.id,scopeVersionId:selected.scopeVersionId,obligationId:selected.obligationId,notes,assets},version?undefined:href);}
 async function upload(event:FormEvent<HTMLFormElement>){
   event.preventDefault();const form=new FormData(event.currentTarget),file=form.get("asset");
   if(!(file instanceof File)||!file.size||!version)return;
   setUploading(true);setMessage(null);const intent=uploadIntent.current||crypto.randomUUID();uploadIntent.current=intent;
   try{
     const reserved=await reserveUpload({orgId,projectId,submissionId:version.document.id,purpose:"submission",filename:file.name,byteLength:String(file.size),claimedMime:file.type,visibility:"shared",intent});
     if(!reserved.ok){setMessage(reserved);return;}
     const response=await fetch(reserved.upload.path,{method:"PUT",headers:{...reserved.upload.requiredHeaders,"Idempotency-Key":intent},body:file});
     if(!response.ok){setMessage({ok:false,message:"Upload could not be confirmed. Retry the same file."});return;}
     setAssets(prev=>prev.some(a=>"attachmentId" in a&&a.attachmentId===reserved.attachment.id)?prev:[...prev,{attachmentId:reserved.attachment.id,label:file.name}]);
     uploadIntent.current="";setMessage({ok:true,message:"File uploaded. Save the draft to link the asset, then wait for scanning."});
   }catch{setMessage({ok:false,message:"Upload interrupted. Retry the same file."});}finally{setUploading(false);}
 }
 function addLink(event:FormEvent){event.preventDefault();try{const url=new URL(newLink);if(!/^https?:$/.test(url.protocol)||url.username||url.password||newLink.length>2048)throw Error();setAssets(prev=>[...prev,{label:newLabel.trim(),externalUrl:newLink}]);setNewLabel("");setNewLink("");setMessage(null);}catch{setMessage({ok:false,message:"Use a valid HTTP or HTTPS link without credentials."});}}
 async function discard(index:number){const asset=assets[index];setAssets(prev=>prev.filter((_,i)=>i!==index));
   // Unlinked uploads can be removed immediately; saved references must first be unlinked by saving.
   if("attachmentId" in asset&&!version?.document.assets.some(a=>a.attachmentId===asset.attachmentId)){
     const result=await cancelUpload({orgId,projectId,attachmentId:asset.attachmentId,portal:"agency",reason:"Discard unused submission upload",intent:crypto.randomUUID()});setMessage(result);
   }
 }
 return <section className="panel p-4 space-y-4"><h3 className="font-semibold">{version?"Edit submission draft":"New submission draft"}</h3>
 <form onSubmit={save} className="space-y-3"><label className="block">Submission notes<textarea className="control" value={notes} onChange={e=>setNotes(e.target.value)} maxLength={32768}/></label>
 <h4 className="font-medium">Assets</h4>{assets.length===0&&<p className="text-sm text-muted-foreground">No assets linked yet.</p>}
 {assets.map((a,i)=><div key={i} className="flex flex-wrap items-center gap-2"><p className="min-w-0 flex-1 break-all">{a.label} {"attachmentId" in a?version?.assetStates.find(s=>s.attachmentId===a.attachmentId)?.state??"Uploaded":a.externalUrl}</p><button type="button" className="action" onClick={()=>void discard(i)} disabled={busy||uploading}>Remove asset</button></div>)}
 <div className="flex flex-wrap gap-2"><button className="action solid" type="submit" disabled={busy||uploading||!hydrated}>{busy?"Saving...":"Save submission draft"}</button>{version&&<button className="action" type="button" onClick={()=>router.refresh()} disabled={busy||uploading}>Refresh scan status</button>}</div></form>
 <form className="grid gap-2 sm:grid-cols-[1fr_2fr_auto] items-end" onSubmit={addLink}><label>Asset label<input className="control" required value={newLabel} maxLength={200} onChange={e=>setNewLabel(e.target.value)}/></label><label>External URL<input className="control" type="url" required value={newLink} onChange={e=>setNewLink(e.target.value)}/></label><button className="action" type="submit" disabled={assets.length>=50||busy}>Add link</button></form>
 {version?<form className="space-y-2" onSubmit={upload}><label className="block">Private asset (up to 25 MB)<input name="asset" type="file" required className="control" disabled={uploading||busy} accept="image/png,image/jpeg,image/webp,image/gif,application/pdf,text/plain,text/csv,application/zip,video/mp4,video/webm" onChange={()=>{uploadIntent.current="";}}/></label><button className="action" type="submit" disabled={uploading||busy||!hydrated||assets.length>=50}>{uploading?"Uploading...":"Upload private asset"}</button><p className="text-xs text-muted-foreground">Files are private until scanning passes and the submission is published. Use an external link for larger files.</p></form>:<p className="text-sm text-muted-foreground">Save a draft before uploading files.</p>}
 {message&&<p role={message.ok?"status":"alert"}>{message.message}</p>}</section>;
}
function FeedbackPanel({items,reviewId,canAdd,client,run,busy,next}:{items:Feedback[];reviewId:string;canAdd:boolean;client:boolean;run:Run;busy:boolean;next?:string}){
 async function submit(event:FormEvent<HTMLFormElement>){event.preventDefault();const form=event.currentTarget,data=new FormData(form);const result=await run("feedback",{reviewId,kind:value(data,"kind"),body:value(data,"body"),visibility:client?"shared":value(data,"visibility")});if(result.ok)form.reset();}
 return <section className="panel p-4 space-y-3"><h3 className="font-semibold">Review feedback</h3>{items.length?items.map(item=><div key={item.id} className="border-t border-border pt-2 space-y-1"><p className="text-sm font-medium">{item.authorName} · {display(item.kind)} · {item.visibility}</p><p className="whitespace-pre-wrap break-words">{item.body}</p><p className="text-xs text-muted-foreground">{new Date(item.createdAt).toLocaleString()}</p></div>):<p>No feedback recorded.</p>}
 {next&&<Link className="action" href={next}>Next feedback</Link>}{canAdd&&<form className="space-y-2" onSubmit={submit}><div className="grid sm:grid-cols-2 gap-2"><label>Feedback type<select className="control" name="kind"><option value="comment">Comment</option><option value="revision_request">Revision request</option><option value="scope_change_request">Scope change request</option></select></label>{!client&&<label>Visibility<select name="visibility" className="control"><option value="shared">Shared with client</option><option value="internal">Agency only</option></select></label>}</div><label>Feedback<textarea name="body" className="control" required maxLength={8192}/></label><button className="action" disabled={busy} type="submit">Add feedback</button></form>}</section>;
}
function RoundEditor({round,feedback,submission,run,busy}:{round?:RevisionRound;feedback:Feedback[];submission:SubmissionVersion;run:Run;busy:boolean}){
 const [chosen,setChosen]=useState<RevisionItem[]>(round?.items??[]);
 const available=feedback.filter(f=>!chosen.some(i=>i.feedbackId===f.id));
 function update(id:string,patch:Partial<RevisionItem>){setChosen(prev=>prev.map(i=>i.feedbackId===id?{...i,...patch}:i));}
 async function submit(event:FormEvent){event.preventDefault();const result=await run("revision",round?{op:"save",roundId:round.id,guard:round.guard,items:chosen}:{op:"create",deliverableId:submission.document.deliverableId,submissionId:submission.document.id,items:chosen});if(result.ok&&!round)setChosen([]);}
 return <form className="space-y-3" onSubmit={submit}><h4 className="font-medium">{round?"Edit classifications":"Group feedback into a revision round"}</h4>
 {available.length>0&&<label>Add feedback item<select className="control" value="" onChange={e=>{if(e.target.value)setChosen(prev=>[...prev,{feedbackId:e.target.value,classification:"needs_clarification"}]);}}><option value="">Choose feedback</option>{available.map(f=><option key={f.id} value={f.id}>{f.body.slice(0,80)}</option>)}</select></label>}
 {chosen.map(item=><div key={item.feedbackId} className="border-t border-border pt-3 space-y-2"><p className="break-words">{feedback.find(f=>f.id===item.feedbackId)?.body??"Previously assigned feedback"}</p><label>Classification<select className="control" value={item.classification} onChange={e=>update(item.feedbackId,{classification:e.target.value as RevisionItem["classification"]})}><option value="included">Included revision</option><option value="correction">Agency correction</option><option value="out_of_scope">Out of scope</option><option value="needs_clarification">Needs clarification</option></select></label><label>Shared reason<input className="control" value={item.sharedReason??""} onChange={e=>update(item.feedbackId,{sharedReason:e.target.value})}/></label><label>Internal reasoning<input className="control" value={item.internalReason??""} onChange={e=>update(item.feedbackId,{internalReason:e.target.value})}/></label><button type="button" className="action" onClick={()=>setChosen(prev=>prev.filter(i=>i.feedbackId!==item.feedbackId))}>Remove item</button></div>)}
 <button className="action" type="submit" disabled={!chosen.length||busy}>Save round draft</button></form>;
}
function RevisionPanel({data,submission,run,busy,feedback,next}:{data:DeliveryOverview;submission:SubmissionVersion;run:Run;busy:boolean;feedback:Feedback[];next?:string}){
 const manage=data.canManage&&data.canWrite,assigned=new Set(data.rounds.filter(r=>r.state!=="reversed").flatMap(r=>r.items.map(i=>i.feedbackId)));
 return <section className="panel p-4 space-y-4"><h3 className="font-semibold">Revision rounds</h3><p>Included rounds consumed: {data.selected?.allowance.consumed}. Remaining: {data.selected?.allowance.unlimited?"Unlimited":data.selected?.allowance.remaining??"Unavailable"}.</p>
 {data.rounds.map(round=><div key={round.id} className="border-t border-border pt-3 space-y-2"><h4 className="font-medium">Round {round.roundNo} · {display(round.state)}</h4>{round.items.map(item=><p key={item.feedbackId} className="text-sm break-words">{display(item.classification)} {item.sharedReason??""} {data.canManage&&item.internalReason? " · Internal: "+item.internalReason:""}</p>)}{round.sharedReason&&<p>{round.sharedReason}</p>}{round.events.map(e=><p key={e.id} className="text-sm">{display(e.kind)} · {e.delta>0?"+":""}{e.delta} · {e.reason??"Recorded"}</p>)}
 {manage&&round.state==="draft"&&<><RoundEditor key={round.guard} round={round} feedback={feedback} submission={submission} run={run} busy={busy}/><form onSubmit={e=>{e.preventDefault();void run("revision",{op:"confirm",roundId:round.id,expectedRoundRevision:round.guard,expectedAllowanceEpoch:round.allowanceEpoch,sharedReason:text(new FormData(e.currentTarget),"reason")});}} className="space-y-2"><p>Confirming commits the agency to this round and consumes {round.potentialDelta} included allowance.</p><label>Shared confirmation reason<input name="reason" className="control"/></label><button className="action solid" disabled={busy||round.potentialDelta===1&&round.allowance.remaining===0}>Confirm round</button></form></>}
 {manage&&round.state==="confirmed"&&round.events.some(e=>e.kind==="confirmation"&&e.delta===1)&&<form className="space-y-2" onSubmit={e=>{e.preventDefault();void run("revision",{op:"reverse",roundId:round.id,confirmationEventId:round.events.find(e=>e.kind==="confirmation")!.id,reason:value(new FormData(e.currentTarget),"reason")});}}><label>Reversal reason<input name="reason" className="control" required/></label><button className="action" disabled={busy}>Reverse included round</button></form>}</div>)}
 {!data.rounds.length&&<p>No revision rounds recorded.</p>}{next&&<Link className="action" href={next}>Next rounds</Link>}{manage&&feedback.some(f=>!assigned.has(f.id))&&<RoundEditor feedback={feedback.filter(f=>!assigned.has(f.id))} submission={submission} run={run} busy={busy}/>}</section>;
}
function CorrectionEditor({data,run,busy,href,version}:{data:DeliveryOverview;run:Run;busy:boolean;href:(id:string)=>string;version?:Correction}){
 const d=data.selected!;
 return <form className="panel p-4 space-y-3" onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);const inputs={explanation:value(f,"explanation"),correctionTerms:value(f,"terms")};void run("correction",version?{...inputs,op:"save",correctionId:version.document.id,guard:version.guard}:{...inputs,op:"create",deliverableId:d.id,scopeVersionId:d.scopeVersionId,priorObligationId:d.obligationId},version?undefined:href);}}>
 <h3 className="font-semibold">{version?"Edit correction":"Document post-acceptance correction"}</h3><p className="text-sm">Remediation must address the original acceptance criteria. Changes to commercial terms require an approved change order.</p><label>Explanation<textarea className="control" required name="explanation" defaultValue={version?.document.explanation} maxLength={8192}/></label><label>Correction terms<textarea className="control" required name="terms" defaultValue={version?.document.correctionTerms} maxLength={8192}/></label><button className="action" disabled={busy}>Save correction draft</button></form>;
}
export function DeliveryWorkspace({orgId,projectId,portal,data,openEditor=false}:{orgId:string;projectId:string;portal:"agency"|"client";data:DeliveryOverview;openEditor?:boolean}){
 const router=useRouter(),base="/"+portal+"/projects/"+projectId+"/deliverables",d=data.selected,client=portal==="client";
 const link=(path:string,params:Record<string,string>={})=>path+"?"+new URLSearchParams({org:orgId,...params});
 const detail=d?base+"/"+d.id:base;
 const submissionHref=(id:string)=>link(detail+"/submissions/"+id),correctionHref=(id:string)=>link(detail+"/corrections/"+id);
 const [busy,setBusy]=useState(false),[notice,setNotice]=useState<Result|null>(null),[creating,setCreating]=useState(openEditor),[correctionCreating,setCorrectionCreating]=useState(false),[dialog,setDialog]=useState<{kind:"submission"|"correction";action:"publish"|"withdraw"|"approve"|"reject"|"request_changes"}|null>(null);
 const intent=useRef<{fingerprint:string;key:string}|null>(null),s=data.submission,c=data.correction;
 const run:Run=async(kind,input,destination)=>{
   setBusy(true);setNotice(null);const fingerprint=JSON.stringify([kind,input]);
   if(intent.current?.fingerprint!==fingerprint)intent.current={fingerprint,key:crypto.randomUUID()};
   try{
     const result=await deliveryAction({kind,portal,payload:{orgId,projectId,intent:intent.current.key,...input}});setNotice(result);
     if(result.ok){intent.current=null;setDialog(null);setCreating(false);setCorrectionCreating(false);if(destination)router.push(destination(result.id));router.refresh();}
     return result;
   }catch{const result={ok:false as const,message:"The result could not be confirmed. Retry the same action."};setNotice(result);return result;}finally{setBusy(false);}
 };
 async function download(id:string){setBusy(true);try{const response=await requestDownload({orgId,projectId,attachmentId:id,portal,disposition:"attachment"});if(response.ok)window.location.assign(response.url);else setNotice(response);}finally{setBusy(false);}}
 const selectedVersion=dialog?.kind==="correction"?c:s;
 function confirm(event:FormEvent<HTMLFormElement>){event.preventDefault();if(!dialog||!selectedVersion)return;const f=new FormData(event.currentTarget),kind=dialog.kind,id=selectedVersion.document.id,action=dialog.action;
  if(action==="publish")void run(kind,{op:"publish",[kind+"Id"]:id,expectedDraftDigest:selectedVersion.guard,...(kind==="submission"?{supersedePendingReviewId:s?.pendingReviewId??null}:{})});
  else if(action==="withdraw")void run(kind,{op:"withdraw",[kind+"Id"]:id,reviewId:selectedVersion.reviewId,termsHash:selectedVersion.hash,reason:value(f,"reason")});
  else void run(kind==="submission"?"submissionDecision":"correctionDecision",{targetKind:kind,targetId:id,reviewId:selectedVersion.reviewId,termsHash:selectedVersion.hash,decision:action,...(action==="approve"?{acknowledged:f.get("ack")==="on",acknowledgementText:selectedVersion.acknowledgementText}:{reason:value(f,"reason")})});
 }
 const actionButtons=(kind:"submission"|"correction",v:SubmissionVersion|Correction)=><div className="flex flex-wrap gap-2">{v.canPublish&&<button className="action solid" onClick={()=>setDialog({kind,action:"publish"})}>Publish {kind}</button>}{v.canWithdraw&&<button className="action" onClick={()=>setDialog({kind,action:"withdraw"})}>Withdraw {kind}</button>}{v.canDecide&&(["approve","reject","request_changes"] as const).map(action=><button key={action} className={action==="approve"?"action solid capitalize":"action capitalize"} onClick={()=>setDialog({kind,action})}>{display(action)} {kind}</button>)}</div>;
 const currentPath=c?detail+"/corrections/"+c.document.id:s?detail+"/submissions/"+s.document.id:detail;
 return <div className="space-y-4">
 <Link className="underline text-sm" href={d?link(base):link("/"+portal+"/projects/"+projectId)}>{d?"Back to deliverables":"Back to project"}</Link>
 <div className="page-head"><div><h1>{d?d.name:"Deliverables"}</h1><p>{data.projectName}</p></div>{d&&data.canWrite&&d.obligationState!=="accepted"&&!creating&&<button className="action solid" onClick={()=>setCreating(true)}>New submission</button>}</div>
 {notice&&<p role={notice.ok?"status":"alert"}>{notice.message}</p>}
 {!d?<section className="panel p-4 space-y-3"><h2>Deliverable commitments</h2>{!data.effective&&<p>Approved scope is required before publication.</p>}
 {data.deliverables.map(item=><div key={item.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3"><Link className="font-medium underline" href={link(base+"/"+item.id)}>{item.name}</Link><span className="capitalize">{display(item.obligationState)}</span><span>{item.allowance.consumed} used · {item.allowance.unlimited?"Unlimited":item.allowance.remaining+" remaining"}</span></div>)}{!data.deliverables.length&&<p>No deliverables available.</p>}{data.next&&<Link className="action" href={link(base,{after:data.next})}>Next deliverables</Link>}</section>:<>
 <section className="panel p-4 space-y-2"><h2>Commitment</h2><p className="capitalize">{display(d.obligationState)} · {d.required?"Required":"Optional"}</p><p className="break-words">{d.description}</p><h3 className="font-medium">Acceptance criteria</h3><p className="whitespace-pre-wrap break-words">{d.acceptanceCriteria}</p><p>{d.allowance.consumed} revisions consumed · {d.allowance.unlimited?"Unlimited":d.allowance.remaining+" remaining"} · Due {d.dueDate??"Unspecified"}</p></section>
 {creating&&<SubmissionEditor key="new" orgId={orgId} projectId={projectId} selected={d} run={run} href={submissionHref} busy={busy}/>}
 {s&&!c&&<><section className="panel p-4 space-y-3"><h2>Submission version {s.document.versionNo}</h2><p className="capitalize">{display(s.state)}</p><p className="whitespace-pre-wrap break-words">{s.document.notes}</p><h3 className="font-medium">Submitted acceptance criteria</h3><p className="whitespace-pre-wrap break-words">{s.document.criteria.acceptanceCriteria}</p>
 {s.document.assets.map(a=><div key={a.position} className="flex flex-wrap items-center gap-2"><span className="break-all">{a.label}</span>{a.externalUrl?<a href={a.externalUrl} className="underline" target="_blank" rel="noopener noreferrer nofollow">Open external asset</a>:a.attachmentId&&s.assetStates.find(x=>x.attachmentId===a.attachmentId)?.state==="clean"?<button className="action" onClick={()=>void download(a.attachmentId!)} disabled={busy}>Download private asset</button>:<span className="text-sm">Awaiting clean scan</span>}</div>)}
 {s.hash&&<p className="text-xs break-all text-muted-foreground">SHA-256 {s.hash}</p>}<Receipt receipt={s.receipt}/>{actionButtons("submission",s)}{s.state==="draft"&&!s.canPublish&&<p>Complete the draft, link verified assets and designate an approver before publication.</p>}</section>
 {s.canEdit&&!creating&&<SubmissionEditor key={s.guard} orgId={orgId} projectId={projectId} selected={d} version={s} run={run} href={submissionHref} busy={busy}/>}</>}
 {c&&<><section className="panel p-4 space-y-3"><h2>Correction authorization</h2><p className="capitalize">{display(c.state)}</p><p className="whitespace-pre-wrap break-words">{c.document.explanation}</p><p className="whitespace-pre-wrap break-words">{c.document.correctionTerms}</p><p>Original criteria: {c.document.acceptanceCriteria}</p>{c.hash&&<p className="text-xs break-all">SHA-256 {c.hash}</p>}<Receipt receipt={c.receipt}/>{actionButtons("correction",c)}</section>{c.canEdit&&<CorrectionEditor key={c.guard} data={data} version={c} run={run} busy={busy} href={correctionHref}/>}</>}
 {!s&&!c&&!creating&&<p>No submissions available.</p>}
 {data.canManage&&data.canWrite&&d.obligationState==="accepted"&&!correctionCreating&&<button className="action" onClick={()=>setCorrectionCreating(true)}>New correction authorization</button>}{correctionCreating&&<CorrectionEditor data={data} run={run} busy={busy} href={correctionHref}/>}
 <section className="panel p-4 space-y-3"><h3 className="font-semibold">Submission history</h3>{[...data.submissions].sort((a,b)=>b.versionNo-a.versionNo).map(v=><div key={v.id} className="flex justify-between gap-2"><Link className="underline" href={submissionHref(v.id)}>Version {v.versionNo}</Link><span className="capitalize">{display(v.state)}</span></div>)}{!data.submissions.length&&<p>No submissions recorded.</p>}{data.historyNext&&<Link className="action" href={link(currentPath,{historyAfter:data.historyNext})}>Next submissions</Link>}
 <h3 className="font-semibold">Correction history</h3>{data.corrections.map(v=><div key={v.id} className="flex justify-between gap-2"><Link className="underline" href={correctionHref(v.id)}>{new Date(v.createdAt).toLocaleDateString()}</Link><span className="capitalize">{display(v.state)}</span></div>)}{!data.corrections.length&&<p>No correction authorizations.</p>}{data.correctionNext&&<Link className="action" href={link(currentPath,{correctionAfter:data.correctionNext})}>Next corrections</Link>}</section>
 {data.feedback&&(c?.reviewId||s?.reviewId)&&<FeedbackPanel items={data.feedback.items} reviewId={(c?.reviewId||s?.reviewId)!} canAdd={client||data.canWrite} client={client} run={run} busy={busy} next={data.feedback.next?link(currentPath,{feedbackAfter:data.feedback.next}):undefined}/>}
 {s&&!c&&data.agencyRole!=="finance"&&<RevisionPanel data={data} submission={s} run={run} busy={busy} feedback={data.feedback?.items??[]} next={data.roundNext?link(currentPath,{roundAfter:data.roundNext}):undefined}/>}
 </>}
 <Dialog open={!!dialog} onOpenChange={open=>{if(!open&&!busy)setDialog(null);}}><DialogContent><DialogTitle className="capitalize">{display(dialog?.action??"Confirm")} {dialog?.kind}</DialogTitle><DialogDescription>{dialog?.action==="publish"?"Publish exact saved terms. Any named pending review will be superseded.":dialog?.action==="approve"?"Confirm the exact version and displayed criteria.":"Record the reason. Historical evidence remains available."}</DialogDescription><form className="space-y-3" onSubmit={confirm}>{dialog?.action==="approve"?<label className="flex items-start gap-2"><input type="checkbox" name="ack" required/><span className="break-all">{selectedVersion?.acknowledgementText}</span></label>:dialog?.action!=="publish"?<label>Reason<textarea className="control" required name="reason"/></label>:null}<button className="action solid" type="submit" disabled={busy}>{busy?"Recording...":"Confirm "+display(dialog?.action??"action")}</button>{notice&&!notice.ok&&<p role="alert">{notice.message}</p>}</form></DialogContent></Dialog>
 </div>;
}
