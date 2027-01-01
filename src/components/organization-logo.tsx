"use client";
import {useState,useSyncExternalStore,type FormEvent} from "react";
import {useRouter} from "next/navigation";
import {reserveUpload,getUploadStatus,chooseOrganizationLogo,cancelUpload,requestDownload} from "../server/file-actions";
export function OrganizationLogo({orgId,canEdit,logoId}:{orgId:string;canEdit:boolean;logoId?:string}){
  const hydrated=useSyncExternalStore(()=>()=>{},()=>true,()=>false);
  const router=useRouter();const [upload,setUpload]=useState<{id:string;state:string;filename:string}|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState<{ok:boolean;message:string}|null>(null);
  const [reservationIntent,setReservationIntent]=useState("");
  const [selectionIntent,setSelectionIntent]=useState(""),[cancelIntent,setCancelIntent]=useState(""),[inputVersion,setInputVersion]=useState(0);
  const scope=(id:string)=>({orgId,attachmentId:id,portal:"agency" as const});
  async function submit(e:FormEvent<HTMLFormElement>){e.preventDefault();const file=new FormData(e.currentTarget).get("logo");if(!(file instanceof File)||!file.size)return;setBusy(true);setMessage(null);
    const intent=reservationIntent||crypto.randomUUID();setReservationIntent(intent);
    try{const result=await reserveUpload({orgId,purpose:"organization_logo",filename:file.name,byteLength:String(file.size),claimedMime:file.type,visibility:"internal",intent});
      if(!result.ok){setMessage(result);return;}
      setUpload(result.attachment);
      const response=await fetch(result.upload.path,{method:"PUT",headers:{...result.upload.requiredHeaders,"Idempotency-Key":intent},body:file});
      if(!response.ok){setMessage({ok:false,message:"Upload could not be confirmed. Retry the same file or check its status."});return;}
      const status=await getUploadStatus(scope(result.attachment.id));if(status.ok)setUpload(status.attachment);
      setMessage({ok:true,message:"File uploaded. It remains private until scanning succeeds."});
    }catch{setMessage({ok:false,message:"Upload interrupted. Retry or refresh status."});}finally{setBusy(false);}
  }
  async function refresh(){if(!upload)return;setBusy(true);const result=await getUploadStatus(scope(upload.id));if(result.ok)setUpload(result.attachment);else setMessage(result);setBusy(false);}
  async function activate(){if(!upload)return;setBusy(true);const intent=selectionIntent||crypto.randomUUID();setSelectionIntent(intent);const result=await chooseOrganizationLogo({orgId,attachmentId:upload.id,intent});setMessage(result);if(result.ok){setUpload(null);setInputVersion(v=>v+1);setReservationIntent("");setSelectionIntent("");router.refresh();}setBusy(false);}
  async function cancel(){if(!upload)return;setBusy(true);const intent=cancelIntent||crypto.randomUUID();setCancelIntent(intent);const result=await cancelUpload({...scope(upload.id),reason:"Remove unused logo upload",intent});setMessage(result);if(result.ok){setUpload(null);setInputVersion(v=>v+1);setReservationIntent("");setCancelIntent("");}setBusy(false);}
  async function view(){if(!logoId)return;setBusy(true);const result=await requestDownload({...scope(logoId),disposition:"inline"});if(result.ok)window.location.assign(result.url);else setMessage(result);setBusy(false);}
  return <section className="space-y-3"><h3 className="font-medium">Organization logo</h3><p className="text-sm">PNG, JPEG or WebP, up to 25 MB. Files must pass malware scanning before use.</p>
    {logoId&&<button type="button" className="action" onClick={view} disabled={busy}>View current logo</button>}
    {canEdit&&<form onSubmit={submit} className="space-y-3"><label className="block">Choose logo<input key={inputVersion} name="logo" className="control" type="file" accept="image/png,image/jpeg,image/webp" required disabled={busy} onChange={()=>{setReservationIntent("");setSelectionIntent("");setCancelIntent("");}}/></label><button className="action" type="submit" disabled={busy||!hydrated}>{busy?"Working...":"Upload logo"}</button></form>}
    {upload&&<div className="border-t border-border pt-3 space-y-2"><p className="break-all">{upload.filename} · {upload.state.replaceAll("_"," ")}</p><div className="flex flex-wrap gap-2"><button type="button" className="action" onClick={refresh} disabled={busy}>Refresh scan status</button>{upload.state==="clean"&&<button className="action solid" type="button" onClick={activate} disabled={busy||!canEdit}>Use logo</button>}<button type="button" className="action" onClick={cancel} disabled={busy}>Remove upload</button></div></div>}
    {message&&<p role={message.ok?"status":"alert"}>{message.message}</p>}
  </section>;
}
