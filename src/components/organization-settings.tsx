"use client";

import { useState, useTransition, type FormEvent } from "react";
import Link from "next/link";
import { OrganizationLogo } from "./organization-logo";
import { saveOrganization } from "../server/organization-actions";
import type { OrganizationSettings } from "../server/db/organization-contract";

export function OrganizationSettingsForm({ orgId, initial, intent: initialIntent, canEdit, timezones, logoId }: {
  orgId: string;
  initial: OrganizationSettings;
  intent: string;
  canEdit: boolean;
  timezones: string[];
  logoId?:string;
}) {
  const [fields, setFields] = useState(initial);
  const [intent, setIntent] = useState(initialIntent);
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFeedback(null);
    const storageKey = "ordyn.organization.update:" + orgId + ":" + fields.guard;
    let operationIntent = intent;
    try {
      operationIntent = sessionStorage.getItem(storageKey) ?? intent;
      sessionStorage.setItem(storageKey, operationIntent);
    } catch { /* The server guard still prevents duplicate effects. */ }
    startTransition(async () => {
      const result = await saveOrganization({ ...fields, orgId, intent: operationIntent }).catch(() => ({
        ok: false as const, message: "The response was interrupted. Retry the same request or refresh to check the current state.",
      }));
      if (result.ok) {
        try { sessionStorage.removeItem(storageKey); } catch { /* Optional browser storage. */ }
        setFields(result.settings);
        setIntent(result.intent);
        setFeedback({ ok: true, message: "Organization settings saved." });
      } else {
        setFeedback({ ok: false, message: result.message });
      }
    });
  }

  return <div className="space-y-5">
    <div className="page-head"><div><h1>Organization settings</h1><p>Manage workspace identity and defaults.</p></div></div>
    {!canEdit && <p className="panel p-4" role="status">Settings are read-only while your subscription is restricted. <Link href={"/agency/settings/billing?org=" + orgId} className="underline">View plan and usage</Link></p>}
    <form onSubmit={submit} className="panel p-5 max-w-3xl space-y-5">
      <h2>Identity and defaults</h2>
      <fieldset disabled={!canEdit || pending} className="grid grid-cols-1 gap-4 sm:grid-cols-2 min-w-0">
        <label className="grid gap-2">Organization name
          <input className="control w-full" required minLength={2} maxLength={120} value={fields.name} onChange={e => setFields({ ...fields, name: e.target.value })} />
        </label>
        <label className="grid gap-2">Workspace slug
          <input className="control w-full" required maxLength={63} pattern="[a-z0-9]+(-[a-z0-9]+)*" value={fields.slug} onChange={e => setFields({ ...fields, slug: e.target.value })} />
        </label>
        <label className="grid gap-2">Timezone
          <select className="control w-full min-w-0" value={fields.timezone} onChange={e => setFields({ ...fields, timezone: e.target.value })}>
            {[...new Set(["UTC", fields.timezone, ...timezones])].map(zone => <option key={zone} value={zone}>{zone}</option>)}
          </select>
        </label>
        <label className="grid gap-2">Default currency
          <select className="control w-full" value={fields.defaultCurrency} onChange={e => setFields({ ...fields, defaultCurrency: e.target.value === "INR" ? "INR" : "USD" })}>
            <option value="INR">Indian Rupee (INR)</option><option value="USD">US Dollar (USD)</option>
          </select>
        </label>
      </fieldset>
      <p>Timezone and currency defaults apply to future work and display. Existing project currency and approved terms are preserved.</p>
      {feedback && <p role={feedback.ok ? "status" : "alert"}>{feedback.message}</p>}
      <button className="action solid whitespace-nowrap" type="submit" disabled={!canEdit || pending}>{pending ? "Saving..." : "Save settings"}</button>
    </form>
    <section className="panel p-5 max-w-3xl">
      <h2>Brand and ownership</h2>
      <OrganizationLogo orgId={orgId} canEdit={canEdit} logoId={logoId}/>
      <p className="mt-2">Ownership transfers are managed from the team workspace.</p>
      <Link href={"/agency/settings/team?org="+orgId} className="mt-3 block underline">Ownership offers</Link>
      <Link href="/account" className="mt-3 inline-block underline">Account security</Link>
    </section>
  </div>;
}
