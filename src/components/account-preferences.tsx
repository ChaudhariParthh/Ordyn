"use client";

import {useState,useTransition,useSyncExternalStore,type FormEvent} from "react";
import {useTheme} from "next-themes";
import {saveAccountPreferences} from "../server/account-actions";
import type {AccountPreferences} from "../server/db/account-contract";
import {applyAccountTheme} from "./theme-provider";

const subscribe=()=>()=>{};

export function AccountPreferencesForm({initial,intent:initialIntent,showAppearance}:{
  initial:AccountPreferences;intent:string;showAppearance:boolean;
}) {
  const {theme:deviceTheme,setTheme}=useTheme();
  const [settings,setSettings]=useState(initial);
  const [themeChoice,setThemeChoice]=useState<AccountPreferences["theme"]|null>(null);
  const [intent,setIntent]=useState(initialIntent);
  const [feedback,setFeedback]=useState<{ok:boolean;message:string}|null>(null);
  const [pending,startTransition]=useTransition();
  const mounted=useSyncExternalStore(subscribe,()=>true,()=>false);
  const localTheme=mounted&&(deviceTheme==="light"||deviceTheme==="dark"||deviceTheme==="system")?deviceTheme:"system";
  const selectedTheme=themeChoice??(settings.themeVersion?settings.theme:localTheme);
  function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    setFeedback(null);
    const key="ordyn.account.preferences:"+settings.guard;
    let operationIntent=intent;
    try{operationIntent=sessionStorage.getItem(key)??intent;sessionStorage.setItem(key,operationIntent);}catch{/* Optional browser storage. */}
    startTransition(async()=>{
      const result=await saveAccountPreferences({
        displayName:settings.displayName,theme:selectedTheme,optionalReviewReminderEmail:settings.optionalReviewReminderEmail,
        guard:settings.guard,intent:operationIntent,
      }).catch(()=>({ok:false as const,message:"The response was interrupted. Retry the same save or refresh to check your preferences."}));
      if(result.ok){
        try{sessionStorage.removeItem(key);}catch{/* Optional browser storage. */}
        setSettings(result.settings);
        setThemeChoice(result.settings.theme);
        setIntent(crypto.randomUUID());
        if(result.settings.themeVersion)applyAccountTheme(result.settings.theme,result.settings.themeVersion,setTheme);
        setFeedback({ok:true,message:"Account preferences saved."});
      }else setFeedback(result);
    });
  }
  return <form className="space-y-4 border-b border-border pb-5" onSubmit={submit}>
    <h2 className="panel-heading">Profile and preferences</h2>
    <fieldset disabled={pending} className="grid gap-4 min-w-0">
      <label className="grid gap-2">Display name
        <input className="control w-full" required minLength={2} maxLength={120} value={settings.displayName} onChange={event=>setSettings({...settings,displayName:event.target.value})}/>
      </label>
      {showAppearance&&<label className="grid gap-2">Saved appearance
        <select className="control w-full" value={selectedTheme} onChange={event=>setThemeChoice(event.target.value as AccountPreferences["theme"])}>
          <option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option>
        </select>
        <span className="text-sm">Your saved appearance follows your account. The workspace appearance button still lets you adjust this device.</span>
      </label>}
      <label className="flex items-start gap-3">
        <input type="checkbox" className="mt-1" checked={settings.optionalReviewReminderEmail} onChange={event=>setSettings({...settings,optionalReviewReminderEmail:event.target.checked})}/>
        <span>Send optional review reminder emails</span>
      </label>
    </fieldset>
    <p className="text-sm">Essential invitations, decisions, security, billing and retention notices remain enabled. Scheduled reminder delivery is part of the upcoming notification workflow.</p>
    {feedback&&<p role={feedback.ok?"status":"alert"}>{feedback.message}</p>}
    <button type="submit" className="action solid whitespace-nowrap" disabled={pending}>{pending?"Saving...":"Save preferences"}</button>
  </form>;
}
