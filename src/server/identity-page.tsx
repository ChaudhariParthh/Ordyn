import { Suspense } from "react";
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
  "agency/settings/billing",
  "agency/settings/organization",
  "agency/settings/team",
  "client/dashboard",
  "invite",
];
export async function IdentityPage({
  path,
  org,
  error,
  plan,
}: {
  path: string;
  org?: string;
  error?: string;
  plan?: string;
}) {
  if (!Object.hasOwn(forms, path) && !protectedPages.includes(path)) notFound();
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
  const client = path === "client/dashboard";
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

  if (path === "agency/settings/team") {
    return <>{themeSync}<Suspense fallback={<main className="entry"><p role="status">Loading team...</p></main>}><AgencyTeamPage user={user} orgId={selected.org} /></Suspense></>;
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
  if (!client) return <>{themeSync}<Agency data={await agencyData(user, selected.org)} /></>;
  const rows = await withLocalTransaction(
    roleUrl("client"),
    {
      actorId: user.actorId,
      sessionId: user.sessionId,
      orgId: selected.org,
      portal: selected.portal,
    },
    async (tx) => {
      const result = await tx.execute(
        sql`select title,status from client_projects where org_id=${selected.org} order by title limit 50`,
      );
      return result.rows as { title: string; status: string }[];
    },
  );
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
          <section className="panel p-5">
            <h2 className="mb-4">Assigned projects</h2>
            {rows.length ? (
              rows.map((p, i) => (
                <p
                  className="flex items-center justify-between gap-3 border-t border-border py-3"
                  key={i}
                >
                  <span className="font-medium">{p.title}</span>
                  <span className="state capitalize" data-status={p.status}>
                    {p.status.replaceAll("_", " ")}
                  </span>
                </p>
              ))
            ) : (
              <p className="mt-3">No projects available yet.</p>
            )}
          </section>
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

async function AgencyTeamPage({user,orgId}:{user:Identity;orgId:string}) {
  const result=await Promise.all([
    agencyData(user,orgId,true),
    withLocalTransaction(roleUrl("business"),{actorId:user.actorId,sessionId:user.sessionId,portal:"agency",orgId},async tx=>{
      const {rows}=await tx.execute(sql`select ordyn_private.agency_role(${orgId}::uuid) as role`);
      const team=["owner","admin"].includes(String(rows[0]?.role))?await readTeam(tx,orgId):undefined;
      const offers=await readOwnershipOffers(tx,orgId);
      return {team,offers};
    }),
  ]).catch(()=>null);
  if(!result) return <main className="entry"><h1>Team unavailable</h1><p role="alert">The team could not be loaded. Check your access and try again.</p><Link href={"/agency/dashboard?org="+orgId}>Return to dashboard</Link></main>;
  const [data,{team,offers}]=result;
  return <Agency data={data} team={team} ownershipOffers={offers} canInvite={data.entitlement?.features?.newWorkEligible===true} />;
}
