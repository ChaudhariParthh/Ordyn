import {ReviewInbox} from "@/components/review-inbox";
import {readReviews} from "./db/reviews";
import {DeliveryWorkspace} from "@/components/delivery-workspace";
import {readDeliveryOverview} from "./db/deliverables";
import { Suspense } from "react";
import {ScopeWorkspace} from "@/components/scope-workspace";
import {readScopeOverview} from "./db/scopes";
import { NotificationInbox } from "@/components/notification-inbox";
import { readNotificationInbox } from "./db/notifications";
import { Agency } from "@/components/agency";
import { PlanUsageStatus } from "@/components/plan-usage";
import { agencyData } from "./agency-dashboard";
import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { headers, cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { sql } from "drizzle-orm";
import { AuthForm } from "@/components/auth-form";
import { Logo } from "@/components/identity";
import { drizzle } from "drizzle-orm/node-postgres";
import { AccountPreferencesForm } from "@/components/account-preferences";
import { readAccountPreferences } from "./db/account-preferences";
import { AccountThemeSync, ThemeToggle } from "@/components/theme-provider";
import {
  identity,
  limit,
  roleUrl,
  workspaces,
  googleReady,
  db,
  type Identity,
} from "./auth";
import { readOwnershipOffers } from "./db/ownership";
import { readDirectory, readDirectoryDetail, readParticipants } from "./db/directory";
import { readCursor,signCursor } from "./db/cursor";
import { z } from "zod";
import { readTeam } from "./db/team";
import { withLocalTransaction } from "./db/local";

const forms: Record<string, [string, string]> = {
  login: ["login", "Sign in"],
  signup: ["signup", "Create your account"],
  "forgot-password": ["forgot", "Recover your account"],
  "reset-password": ["reset", "Reset password"],
  "verify-email": ["verify", "Verify your email"],
  resend: ["resend", "Resend verification"],
  recovery: ["backup", "Use recovery code"],
  mfa: ["totp", "Verify sign-in"],
};
const protectedPages = [
  "account",
  "terms-acceptance",
  "select-workspace",
  "agency/onboarding",
  "agency/dashboard",
  "agency/notifications",
  "agency/approvals",
  "agency/projects",
  "agency/scope-agreements",
  "agency/clients",
  "agency/settings/billing",
  "agency/settings/organization",
  "agency/settings/team",
  "client/dashboard",
  "client/notifications",
  "client/approvals",
  "client/projects",
  "invite",
];
export async function IdentityPage({
  path,
  org,
  error,
  plan,
  query={},
}: {
  path: string;
  org?: string;
  error?: string;
  plan?: string;
  query?: Record<string,string|undefined>;
}) {
  const directoryDetail=/^agency\/(projects|clients)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(path);
  const clientDetail=/^client\/projects\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(path);
  const scopeRoute=/^(agency|client)\/projects\/([0-9a-f-]{36})\/scope(?:\/(edit|history|versions\/([0-9a-f-]{36})))?$/i.exec(path);
  const deliveryRoute=/^(agency|client)\/projects\/([0-9a-f-]{36})\/deliverables(?:\/([0-9a-f-]{36})(?:\/(submit|revisions|submissions\/([0-9a-f-]{36})|corrections\/([0-9a-f-]{36})))?)?$/i.exec(path);
  if (!Object.hasOwn(forms, path) && !protectedPages.includes(path) && !directoryDetail && !clientDetail && !scopeRoute && !deliveryRoute) notFound();
  const invite = !!(await cookies()).get("ordyn-invite");
  const user = await identity(new Headers(await headers()));
  if (user && !(await limit("read:" + user.actorId, 60, 60)))
    return (
      <main className="entry">
        <h1>Please wait before refreshing.</h1>
      </main>
    );
  if (path === "mfa" && user && !user.enrolled)
    return (
      <AuthForm
        action="enroll"
        title="Set up two-factor authentication"
        password={user.password}
      />
    );
  if (
    user &&
    user.enrolled &&
    !user.challenged &&
    !["mfa", "recovery"].includes(path)
  )
    redirect("/mfa");
  if (
    user &&
    !user.consent &&
    !["mfa", "recovery", "terms-acceptance"].includes(path)
  )
    redirect("/terms-acceptance");
  if (path === "terms-acceptance") {
    if (!user) redirect("/login");
    if (user.consent) redirect("/select-workspace");
    return (
      <AuthForm action="consent" title="Accept terms and privacy notice" />
    );
  }
  if (Object.hasOwn(forms, path)) {
    if (
      user &&
      (["login", "signup"].includes(path) ||
        (user.challenged && ["mfa", "recovery"].includes(path)))
    )
      redirect("/select-workspace");
    const [action, title] = forms[path];
    return (
      <AuthForm
        action={action}
        title={title}
        google={googleReady && ["login", "signup"].includes(path)}
        invite={invite}
        plan={path === "signup" ? plan : undefined}
        error={!!error}
      />
    );
  }
  if (!user) redirect("/login");
  if (path === "account")
    return (
      <Security
        user={user}
        showAppearance={(await workspaces(user)).length > 0}
      />
    );
  if (invite && ["invite", "select-workspace"].includes(path)) {
    const raw = (await cookies()).get("ordyn-invite")!.value;
    const { rows } = await db().query(
      "select * from ordyn_private.invite_summary($1,$2,$3)",
      [user.actorId, user.sessionId, createHash("sha256").update(raw).digest()],
    );
    const item = rows[0];
    if (!item)
      return (
        <main className="entry">
          <Logo />
          <h1>Invitation unavailable</h1>
          <p>Check your signed-in email or request a new invitation.</p>
          <AuthForm compact action="logout" title="Sign out" />
          <AuthForm compact action="dismiss" title="Leave invitation" />
        </main>
      );
    if (["owner", "admin"].includes(item.designation) && !user.challenged)
      redirect("/mfa");
    return (
      <AuthForm
        action="accept"
        title="Accept invitation"
        context={[item.label, item.project, item.designation]
          .filter(Boolean)
          .join(" · ")}
        invite
      />
    );
  }
  if (path === "invite") redirect("/select-workspace");
  const choices = await workspaces(user);
  if (path === "select-workspace")
    return (
      <main className="entry">
        <Logo />
        <section className="panel">
          <h1 className="page-heading">Select a workspace</h1>
          {choices.map((c) => (
            <Link
              className="action"
              key={c.org}
              href={"/" + c.portal + "/dashboard?org=" + c.org}
            >
              {c.label} · {c.portal}
            </Link>
          ))}
          {!choices.length && (
            <p>
              No active memberships. Open an invitation or create an agency.
            </p>
          )}
          <Link href="/agency/onboarding">Create an agency</Link>
          <Link href="/account">Account security</Link>
          <AuthForm action="logout" title="Sign out" compact />
        </section>
      </main>
    );
  if (path === "agency/onboarding") {
    if (!user.challenged) redirect("/mfa");
    return <AuthForm action="onboard" title="Create organization" />;
  }
  const client = path.startsWith("client/");
  const matches = choices.filter(
    (c) => c.portal === (client ? "client" : "agency"),
  );
  const selected = org
    ? matches.find((c) => c.org === org)
    : matches.length === 1
      ? matches[0]
      : null;
  if (!selected) redirect("/select-workspace");
  if (["owner", "admin"].includes(selected.member_role) && !user.challenged)
    redirect("/mfa");
  const preferences=await readAccountPreferences(drizzle(db()),user.actorId,user.sessionId).catch(()=>null);
  const themeSync=preferences?.themeVersion?<AccountThemeSync theme={preferences.theme} version={preferences.themeVersion}/>:null;

  if(path==="agency/approvals"||path==="client/approvals"){
    const portal=client?"client":"agency";
    const reviews=await withLocalTransaction(roleUrl(client?"client":"business"),{actorId:user.actorId,sessionId:user.sessionId,orgId:selected.org,portal},tx=>readReviews(tx,selected.org,user.actorId,portal,query)).catch(()=>null);
    if(!reviews)return <main className="entry"><h1>Approvals unavailable</h1><p role="alert">Check your access and refresh.</p></main>;
    if(!client){const agency=await agencyData(user,selected.org);return <>{themeSync}<Agency data={agency} reviewView deliveryContent={<ReviewInbox orgId={selected.org} portal={portal} data={reviews} canRemind={["owner","admin","manager"].includes(agency.role)}/>}/></>;}
    return <div className="workspace customer">{themeSync}<header className="workspace-bar"><Logo/><Link href={"/client/dashboard?org="+selected.org}>Projects</Link><Link href={"/client/approvals?org="+selected.org}>Approvals</Link><Link href={"/client/notifications?org="+selected.org}>Notifications</Link><ThemeToggle/><AuthForm compact action="logout" title="Sign out"/></header><main><ReviewInbox orgId={selected.org} portal={portal} data={reviews} canRemind={false}/></main></div>;
  }
  if(deliveryRoute){
    const portal=client?"client":"agency",projectId=deliveryRoute[2];
    const data=await withLocalTransaction(roleUrl(client?"client":"business"),{actorId:user.actorId,sessionId:user.sessionId,orgId:selected.org,projectId,portal},tx=>readDeliveryOverview(tx,selected.org,projectId,portal,user.actorId,{...query,deliverableId:deliveryRoute[3],submissionId:deliveryRoute[5],correctionId:deliveryRoute[6]})).catch(()=>null);
    if(!data)return <main className="entry"><h1>Deliverables unavailable</h1><p role="alert">Check your project access and try again.</p><Link href={"/"+portal+"/dashboard?org="+selected.org}>Return to workspace</Link></main>;
    const content=<DeliveryWorkspace key={path} orgId={selected.org} projectId={projectId} portal={portal} data={data} openEditor={deliveryRoute[4]==="submit"}/>;
    if(!client)return <>{themeSync}<Agency data={await agencyData(user,selected.org)} deliveryContent={content}/></>;
    return <div className="workspace customer">{themeSync}<header className="workspace-bar"><Logo/><Link href={"/client/dashboard?org="+selected.org}>Projects</Link><Link href={"/client/approvals?org="+selected.org}>Approvals</Link><Link href={"/client/notifications?org="+selected.org}>Notifications</Link><ThemeToggle/><AuthForm compact action="logout" title="Sign out"/></header><main>{content}</main></div>;
  }
  if(scopeRoute){
    const portal=client?"client":"agency",projectId=scopeRoute[2];
    const overview=await withLocalTransaction(roleUrl(client?"client":"business"),{actorId:user.actorId,sessionId:user.sessionId,orgId:selected.org,projectId,portal},tx=>readScopeOverview(tx,selected.org,projectId,portal,user.actorId,{...query,...(scopeRoute[4]?{version:scopeRoute[4]}:{})})).catch(()=>null);
    if(!overview)return <main className="entry"><h1>Scope unavailable</h1><p role="alert">Check your project access and try again.</p><Link href={"/"+portal+"/dashboard?org="+selected.org}>Return to workspace</Link></main>;
    if(!client)return <>{themeSync}<Agency data={await agencyData(user,selected.org)} scopeData={overview} scopeProject={projectId} scopeEdit={scopeRoute[3]==="edit"}/></>;
    return <div className="workspace customer">{themeSync}<header className="workspace-bar"><Logo/><Link href={"/client/dashboard?org="+selected.org}>Projects</Link><Link href={"/client/approvals?org="+selected.org}>Approvals</Link><Link href={"/client/notifications?org="+selected.org}>Notifications</Link><ThemeToggle/><AuthForm compact action="logout" title="Sign out"/></header><main><ScopeWorkspace orgId={selected.org} projectId={projectId} portal="client" data={overview} canWrite={false}/></main></div>;
  }
  if(path==="agency/scope-agreements")return <>{themeSync}<AgencyDirectoryPage user={user} orgId={selected.org} kind="projects" query={query} scopeMode/></>;
  if(directoryDetail) return <>{themeSync}<Suspense fallback={<main className="entry"><p role="status">Loading record...</p></main>}><AgencyDirectoryDetailPage user={user} orgId={selected.org} kind={directoryDetail[1]==="projects"?"projects":"clients"} id={directoryDetail[2]} query={query}/></Suspense></>;
  if (path === "agency/projects" || path === "agency/clients") {
    return <>{themeSync}<Suspense fallback={<main className="entry"><p role="status">Loading directory...</p></main>}><AgencyDirectoryPage user={user} orgId={selected.org} kind={path==="agency/projects"?"projects":"clients"} query={query}/></Suspense></>;
  }
  if (path === "agency/settings/team") {
    return <>{themeSync}<Suspense fallback={<main className="entry"><p role="status">Loading team...</p></main>}><AgencyTeamPage user={user} orgId={selected.org} query={query} /></Suspense></>;
  }
  if (path === "agency/settings/organization") {
    if (!["owner", "admin"].includes(selected.member_role)) return (
      <main className="entry"><h1>Organization settings unavailable</h1><p role="alert">Only organization owners and administrators can manage these settings.</p><Link href={"/agency/dashboard?org=" + selected.org}>Return to dashboard</Link></main>
    );
    return <>{themeSync}<Suspense fallback={<main className="entry"><p role="status">Loading organization settings...</p></main>}>
      <AgencyOrganizationPage user={user} orgId={selected.org} />
    </Suspense></>;
  }
  if (path === "agency/settings/billing") return (
    <>{themeSync}<Suspense fallback={<PlanUsageStatus state="loading" />}>
      <AgencyPlanPage user={user} orgId={selected.org} />
    </Suspense></>
  );
  if(path.endsWith("/notifications")){
    const portal=client?"client":"agency";
    const inbox=await withLocalTransaction(roleUrl(client?"client":"business"),{actorId:user.actorId,sessionId:user.sessionId,orgId:selected.org,portal},tx=>readNotificationInbox(tx,selected.org,portal,user.actorId,query)).catch(()=>null);
    if(!inbox)return <main className="entry"><h1>Notifications unavailable</h1><p role="alert">Check your access and refresh.</p><Link href={"/"+portal+"/dashboard?org="+selected.org}>Return to dashboard</Link></main>;
    if(!client)return <>{themeSync}<Agency data={await agencyData(user,selected.org)} notifications={inbox}/></>;
    return <div className="workspace customer">{themeSync}<header className="workspace-bar"><Logo/><Link href={"/client/dashboard?org="+selected.org}>Projects</Link><ThemeToggle/><AuthForm compact action="logout" title="Sign out"/></header><main><NotificationInbox orgId={selected.org} portal="client" data={inbox}/></main></div>;
  }
  if (!client) return <>{themeSync}<Agency data={await agencyData(user, selected.org)} /></>;
  const result=await withLocalTransaction(roleUrl("client"),{actorId:user.actorId,sessionId:user.sessionId,orgId:selected.org,portal:"client",...(clientDetail?{projectId:clientDetail[1]}:{})},async tx=>{
    if(clientDetail){
      const p=(await tx.execute<{id:string;title:string;description:string|null;status:string;currency_code:string}>(sql`select id,title,description,status,currency_code from client_projects where org_id=${selected.org}::uuid and id=${clientDetail[1]}::uuid`)).rows[0];
      if(!p)throw new Error("Unavailable");
      const authority=(await tx.execute<{designation:string;representative_name:string;expires_at:Date|null}>(sql`select designation,representative_name,expires_at from client_authority where org_id=${selected.org}::uuid and project_id=${p.id}::uuid order by designation`)).rows;
      return {project:p,authority,rows:[],next:undefined,search:"",status:""};
    }
    const search=z.string().trim().max(200).parse(query.search??"");
    const status=z.enum(["","draft","awaiting_scope","active","on_hold","completed","archived"]).parse(query.status??"");
    const scope=[user.actorId,selected.org,"client.project.list",search,status];
    const position=readCursor(scope,query.after);
    const records=(await tx.execute<{id:string;title:string;status:string;sort_name:string}>(sql`select id,title,status,lower(title) as sort_name from client_projects where org_id=${selected.org}::uuid and position(lower(${search}) in lower(title))>0 and (${status}='' or status=${status}) and (${position?.[1]??null}::uuid is null or (lower(title),id)>(${position?.[0]??null},${position?.[1]??null}::uuid)) order by lower(title),id limit 51`)).rows;
    return {project:undefined,authority:[],rows:records.slice(0,50),next:records.length>50?signCursor(scope,[records[49].sort_name,records[49].id]):undefined,search,status};
  }).catch(()=>null);
  if(!result)return <main className="entry"><h1>Project unavailable</h1><p role="alert">Check your project access and try again.</p><Link href={"/client/dashboard?org="+selected.org}>Return to workspace</Link></main>;
  const rows=result.rows;
  return (
    <div className="workspace customer">
      {themeSync}
      <div className="min-w-0">
        <header className="workspace-bar">
          <Logo />
          <Link
            href="/select-workspace"
            className="text-sm font-medium hover:underline"
          >
            Switch workspace
          </Link>
          <Link className="ml-auto" href="/account">
            Account
          </Link>
          <Link href={"/client/approvals?org="+selected.org}>Approvals</Link><Link href={"/client/notifications?org="+selected.org}>Notifications</Link>
          <ThemeToggle />
          <AuthForm compact action="logout" title="Sign out" />
        </header>
        <main>
          <div className="page-head">
            <div>
              <h1>Welcome, {user.name}.</h1>
              <p>{selected.label} · Client portal</p>
            </div>
          </div>
          {result.project?<section className="panel p-5 space-y-3"><Link className="underline" href={"/client/projects?org="+selected.org}>Back to assigned projects</Link><h2 className="panel-heading">{result.project.title}</h2><p className="capitalize">{result.project.status.replaceAll("_"," ")}</p><p>{result.project.description??"No description provided."}</p><p>Project currency {result.project.currency_code}</p><Link className="action" href={"/client/projects/"+result.project.id+"/scope?org="+selected.org}>Scope agreement</Link> <Link className="action" href={"/client/projects/"+result.project.id+"/deliverables?org="+selected.org}>Deliverables</Link><h3 className="font-medium">Current approval authority</h3>{(["scope_commercial","deliverable"] as const).map(designation=>{const grant=result.authority.find(a=>a.designation===designation);return <p key={designation}>{designation==="deliverable"?"Deliverable":"Scope and commercial"} · {grant?.representative_name??"Vacant"}{grant?.expires_at?" · Temporary until "+new Date(grant.expires_at).toISOString():""}</p>;})}</section>:<section className="panel p-5">
            <h2 className="mb-4">Assigned projects</h2>
            <form action="/client/projects" method="get" className="flex flex-wrap items-end gap-3 mb-4"><input type="hidden" name="org" value={selected.org}/><label>Search<input type="search" name="search" className="control" defaultValue={result.search}/></label><label>Status<select name="status" className="control" defaultValue={result.status}><option value="">All</option>{["draft","awaiting_scope","active","on_hold","completed","archived"].map(status=><option key={status} value={status}>{status.replaceAll("_"," ")}</option>)}</select></label><button type="submit" className="action">Filter</button></form>
            {rows.length ? (
              rows.map((p) => (
                <p
                  className="flex items-center justify-between gap-3 border-t border-border py-3"
                  key={p.id}
                >
                  <Link className="font-medium hover:underline" href={"/client/projects/"+p.id+"?org="+selected.org}>{p.title}</Link>
                  <span className="state capitalize" data-status={p.status}>
                    {p.status.replaceAll("_", " ")}
                  </span>
                </p>
              ))
            ) : (
              <p className="mt-3">No projects available yet.</p>
            )}
            {result.next&&<Link className="action mt-3" href={"/client/projects?"+new URLSearchParams({org:selected.org,search:result.search,status:result.status,after:result.next})}>Next page</Link>}
          </section>}
        </main>
      </div>
    </div>
  );
}
async function Security({
  user,
  showAppearance,
}: {
  user: Identity;
  showAppearance: boolean;
}) {
  const preferences=await readAccountPreferences(drizzle(db()),user.actorId,user.sessionId).catch(()=>null);
  const sessions = await db().query(
    "select id,created_at from auth_sessions where user_id=$1 and expires_at>now() order by created_at desc limit 20",
    [user.actorId],
  );
  return (
    <main className="entry">
      {preferences?.themeVersion&&<AccountThemeSync theme={preferences.theme} version={preferences.themeVersion}/>}
      <Logo />
      <section className="panel">
        <h1 className="page-heading">Account security</h1>
        <p>{user.email}</p>
        {showAppearance && <ThemeToggle />}
        {preferences?<AccountPreferencesForm initial={preferences} intent={randomUUID()} showAppearance={showAppearance}/>:<p role="alert">Account preferences are unavailable. Complete security verification or refresh to try again.</p>}
        <Link href="/select-workspace">Workspaces</Link>
        {!user.enrolled ? (
          <Link href="/mfa">Enable two-factor authentication</Link>
        ) : (
          <AuthForm
            compact
            action="codes"
            title="Replace recovery codes"
            password={user.password}
          />
        )}
        {googleReady && !user.google && (
          <AuthForm compact action="link" title="Link Google account" />
        )}
        {user.password && (
          <AuthForm
            compact
            action="password"
            title="Change password"
            password
          />
        )}
        <h2 className="panel-heading">Active sessions</h2>
        {sessions.rows.map((s) => (
          <div key={s.id}>
            {s.created_at.toISOString()}{" "}
            {s.id === user.sessionId ? (
              " · This device"
            ) : (
              <AuthForm
                compact
                sessionId={s.id}
                action="revoke"
                title="Revoke session"
              />
            )}
          </div>
        ))}
        <AuthForm compact action="others" title="Sign out other devices" />
        <AuthForm compact action="all" title="Sign out everywhere" />
        <AuthForm compact action="logout" title="Sign out" />
      </section>
    </main>
  );
}

async function AgencyPlanPage({ user, orgId }: { user: Identity; orgId: string }) {
  const data = await agencyData(user, orgId, true).catch(() => null);
  if (!data) {
    return <PlanUsageStatus state="error" retryHref={"/agency/settings/billing?org=" + encodeURIComponent(orgId)} />;
  }
  return <Agency data={data} planView />;
}

async function AgencyOrganizationPage({ user, orgId }: { user: Identity; orgId: string }) {
  const data = await agencyData(user, orgId, false, true).catch(() => null);
  if (!data?.settings) return <main className="entry">
    <h1>Organization settings unavailable</h1>
    <p role="alert">Settings could not be loaded. Check your access and try again.</p>
    <Link href={"/agency/dashboard?org=" + orgId}>Return to dashboard</Link>
  </main>;
  return <Agency data={data} settingsIntent={randomUUID()} timezones={Intl.supportedValuesOf("timeZone")} />;
}

async function AgencyTeamPage({user,orgId,query}:{user:Identity;orgId:string;query:Record<string,string|undefined>}) {
  const result=await Promise.all([
    agencyData(user,orgId,true),
    withLocalTransaction(roleUrl("business"),{actorId:user.actorId,sessionId:user.sessionId,portal:"agency",orgId},async tx=>{
      const {rows}=await tx.execute(sql`select ordyn_private.agency_role(${orgId}::uuid) as role`);
      const team=["owner","admin"].includes(String(rows[0]?.role))?await readTeam(tx,orgId,query):undefined;
      const offers=await readOwnershipOffers(tx,orgId);
      return {team,offers};
    }),
  ]).catch(()=>null);
  if(!result) return <main className="entry"><h1>Team unavailable</h1><p role="alert">The team could not be loaded. Check your access and try again.</p><Link href={"/agency/dashboard?org="+orgId}>Return to dashboard</Link></main>;
  const [data,{team,offers}]=result;
  return <Agency data={data} team={team} ownershipOffers={offers} canInvite={data.entitlement?.features?.newWorkEligible===true} />;
}

async function AgencyDirectoryPage({user,orgId,kind,query,scopeMode=false}:{user:Identity;orgId:string;kind:"projects"|"clients";query:Record<string,string|undefined>;scopeMode?:boolean}) {
  const result=await Promise.all([agencyData(user,orgId),withLocalTransaction(roleUrl("business"),{actorId:user.actorId,sessionId:user.sessionId,orgId,portal:"agency"},tx=>readDirectory(tx,orgId,kind,query))]).catch(()=>null);
  if(!result)return <main className="entry"><h1>Directory unavailable</h1><p role="alert">Check your access and filters, then try again.</p><Link href={"/agency/"+kind+"?org="+orgId}>Return to directory</Link></main>;
  return <Agency data={result[0]} directory={result[1]} directoryIntent={randomUUID()} scopeDirectory={scopeMode}/>;
}

async function AgencyDirectoryDetailPage({user,orgId,kind,id,query}:{user:Identity;orgId:string;kind:"projects"|"clients";id:string;query:Record<string,string|undefined>}) {
 const result=await Promise.all([agencyData(user,orgId),withLocalTransaction(roleUrl("business"),{actorId:user.actorId,sessionId:user.sessionId,orgId,portal:"agency",...(kind==="projects"?{projectId:id}:{})},async tx=>{const detail=await readDirectoryDetail(tx,orgId,kind,id);return {detail,participants:await readParticipants(tx,orgId,detail,query)};})]).catch(()=>null);
 if(!result)return <main className="entry"><h1>Record unavailable</h1><p role="alert">This record could not be loaded with your current access.</p><Link href={"/agency/"+kind+"?org="+orgId}>Return to directory</Link></main>;
 return <Agency data={result[0]} directoryDetail={result[1].detail} participants={result[1].participants}/>;
}
