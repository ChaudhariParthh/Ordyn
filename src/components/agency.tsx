"use client";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import {
  Bell,
  ChevronDown,
  Search,
  FolderClosed,
  CircleCheck,
  Layers,
  ChartNoAxesColumn,
  Plus,
  CalendarDays,
  Menu as Bars,
  Clock3,
} from "lucide-react";
import { Logo, Menu } from "./identity";
import { AuthForm } from "./auth-form";
import { ThemeToggle } from "./theme-provider";
import { SlidingIndicator } from "./sliding-indicator";
import { Data } from "./records";
import { OwnershipTransfers } from "./ownership-transfers";
import type { TransferOffer } from "../server/db/ownership-contract";
import { ScopeWorkspace } from "./scope-workspace";
import type { ScopeOverview } from "../server/db/scope-contract";
import { NotificationInbox } from "./notification-inbox";
import type { NotificationData } from "../server/db/notifications";
import { ProjectParticipants } from "./project-participants";
import { AgencyDirectoryDetail } from "./agency-directory-detail";
import { AgencyDirectory } from "./agency-directory";
import type { DirectoryData, DirectoryDetail, ParticipantData } from "../server/db/directory-contract";
import { TeamInvitations } from "./team-invitations";
import type { TeamData } from "../server/db/team-contract";
import { OrganizationSettingsForm } from "./organization-settings";
import type { OrganizationSettings } from "../server/db/organization-contract";
import { PlanUsage } from "./plan-usage";
import type { AgencyEntitlements } from "../server/db/entitlements";
import { metrics, sections } from "./navigation";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "./ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";

export type AgencyData = {
  orgId?: string;
  settings?: OrganizationSettings;
  organizationLogoId?: string;
  organizationLogoUrl?: string;
  settingsCanEdit?: boolean;
  entitlement?: AgencyEntitlements;
  newWorkEligible?: boolean;
  ownerTerm?: { price: string; currency: string; cancellationScheduled: boolean };
  name: string;
  organization: string;
  current: string;
  role: string;
  plan?: { name: string; limit: number; recordedProjects?: string };
  active: number;
  approvals: number;
  pending: number | null;
  values: string[];
  projects: string[][];
  projectTargets?: string[];
  orders: string[][];
  quotations: { name: string; amount: string; share?: number }[];
  totals: string[];
  activity: { title: string; time: string; detail: string }[];
  notices: string[];
};
function SearchWorkspace({ data }: { data: AgencyData }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [query, set] = useState("");
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        trigger.current?.click();
      }
    };
    document.addEventListener("keydown", shortcut);
    return () => document.removeEventListener("keydown", shortcut);
  }, []);
  const matches = [...data.projects, ...data.orders].filter((row) =>
    row.join(" ").toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <Dialog>
      <DialogTrigger
        ref={trigger}
        className="find"
        aria-keyshortcuts="Control+k Meta+k"
      >
        <Search />
        <span>Search projects, clients, change orders…</span>
        <kbd>Ctrl K</kbd>
        <span className="sr-only">Search workspace</span>
      </DialogTrigger>
      <DialogContent>
        <DialogTitle>Search workspace</DialogTitle>
        <DialogDescription>
          Find visible projects and change orders by name, client or status.
        </DialogDescription>
        <input
          className="control"
          aria-label="Search"
          type="search"
          value={query}
          onChange={(e) => set(e.target.value)}
        />
        <div className="max-h-[40svh] overflow-auto">
          {matches.map((r, i) => (
            <p key={i} className="border-b border-border py-3">
              {r.join(" · ")}
            </p>
          ))}
          {!matches.length && <p role="status">No matching records.</p>}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function watchHash(callback: () => void) {
  window.addEventListener("hashchange", callback);
  return () => window.removeEventListener("hashchange", callback);
}
const ignoreHash = () => () => {};
function Sidebar({ data: d, demo, planView, settingsView, teamView, directoryView, scopeView, reviewView }: { data: AgencyData; demo: boolean; planView: boolean; settingsView: boolean; teamView: boolean; directoryView?: string; scopeView?: boolean; reviewView?:boolean }) {
  const subView = planView || settingsView || teamView || !!directoryView || !!scopeView || !!reviewView;
  const hash = useSyncExternalStore(
    demo ? ignoreHash : watchHash,
    () => window.location.hash || "#dashboard",
    () => "#dashboard",
  );
  const allowed: Record<string, string> = {
    dashboard: "#dashboard",
    projects: "#projects",
    orders: "#orders",
    approvals: "#approvals",
    revenue: "#quotations",
  };
  return (
    <aside className="agency-sidebar">
      {demo ? <span className="lockup reverse" /> : <Logo reverse />}
      <Menu links={{ "Switch workspace": "/select-workspace" }}>
        <b style={d.organizationLogoUrl?{backgroundImage:`url("${d.organizationLogoUrl}")`,backgroundSize:"cover",backgroundPosition:"center",color:"transparent"}:undefined}>{d.organization[0]}</b>
        <span>
          {d.organization}
          <small>Agency Workspace</small>
        </span>
        <ChevronDown />
      </Menu>
      <nav aria-label="Workspace">
        {sections.map(([label, key, Icon]) => {
          const content = (
            <>
              <Icon />
              {label}
              {key === "approvals" && d.approvals > 0 && <b>{d.approvals}</b>}
            </>
          );
          if(!demo&&key==="approvals")return <Link key={key} href={directoryHref(d,"approvals")} aria-current={reviewView?"page":undefined}>{content}</Link>;
          if(!demo&&key==="scope")return <Link key={key} href={directoryHref(d,"scope-agreements")} aria-current={scopeView?"page":undefined}>{content}</Link>;
          if (!demo && ["projects","clients"].includes(key)) return <Link key={key} href={directoryHref(d,key)} aria-current={directoryView===key ? "page" : undefined}>{content}</Link>;
          if (!demo && key === "team" && ["owner", "admin"].includes(d.role)) return (
            <Link key={key} href={teamHref(d)} aria-current={teamView ? "page" : undefined}>{content}</Link>
          );
          if (!demo && key === "settings" && ["owner", "admin"].includes(d.role)) return (
            <Link key={key} href={settingsHref(d)} aria-current={settingsView ? "page" : undefined}>{content}</Link>
          );
          return !demo && allowed[key] ? (
            <a
              key={key}
              aria-current={!subView && allowed[key] === hash ? "location" : undefined}
              href={subView ? dashboardHref(d, allowed[key]) : allowed[key]}
            >
              {content}
            </a>
          ) : (
            <span
              key={key}
              role="link"
              aria-disabled="true"
              aria-label={label + " — not available yet"}
              title="Not available yet"
            >
              {content}
            </span>
          );
        })}
        {!demo && !subView && <SlidingIndicator active={hash} vertical />}
      </nav>
      {d.plan && (
        <div className="usage">
          Active Projects
          <span>
            {demo ? d.active : d.plan.recordedProjects ?? "Unavailable"} / {d.plan.limit}
          </span>
          {(demo || d.plan.recordedProjects !== undefined) && <progress
            aria-label="Active projects"
            value={demo ? d.active : d.plan.recordedProjects === undefined ? undefined : Math.min(Number(d.plan.recordedProjects), d.plan.limit)}
            max={d.plan.limit || 1}
          />}
          {d.plan.name}
        </div>
      )}
      {!demo && <Link className="mx-3 mb-3 block py-2 text-sm underline underline-offset-4" href={planHref(d)} aria-current={planView ? "page" : undefined}>Plan &amp; usage</Link>}
    </aside>
  );
}

function teamHref(data: AgencyData) {
  return "/agency/settings/team" + (data.orgId ? "?org=" + encodeURIComponent(data.orgId) : "");
}
function settingsHref(data: AgencyData) {
  return "/agency/settings/organization" + (data.orgId ? "?org=" + encodeURIComponent(data.orgId) : "");
}
function planHref(data: AgencyData) {
  return "/agency/settings/billing" + (data.orgId ? "?org=" + encodeURIComponent(data.orgId) : "");
}
function directoryHref(data: AgencyData, kind: string) {
  return "/agency/"+kind+(data.orgId?"?org="+encodeURIComponent(data.orgId):"");
}
function dashboardHref(data: AgencyData, hash: string) {
  return "/agency/dashboard" + (data.orgId ? "?org=" + encodeURIComponent(data.orgId) : "") + hash;
}
export function Agency({
  data: d,
  demo = false,
  planView = false,
  settingsIntent,
  timezones = [],
  team,
  ownershipOffers,
  canInvite = false,
  directory, directoryIntent, directoryDetail, participants, notifications, scopeData, scopeProject, scopeEdit, scopeDirectory, deliveryContent, reviewView,
}: {
  data: AgencyData;
  demo?: boolean;
  planView?: boolean;
  settingsIntent?: string;
  timezones?: string[];
  team?: TeamData;
  ownershipOffers?: TransferOffer[];
  canInvite?: boolean;
  directory?: DirectoryData;
  directoryIntent?: string;
  directoryDetail?: DirectoryDetail;
  participants?: ParticipantData;
  notifications?: NotificationData;
  scopeData?:ScopeOverview;
  scopeProject?:string;
  scopeEdit?:boolean;
  scopeDirectory?:boolean;
  deliveryContent?:ReactNode;
  reviewView?:boolean;
}) {
  const settingsView = !!settingsIntent;
  const subView = planView || settingsView || !!team || !!ownershipOffers || !!directory || !!directoryDetail || !!notifications || !!scopeData || !!deliveryContent;
  const [days, setDays] = useState("30");
  const activities = d.activity.filter(
    (e) =>
      demo || Date.parse(e.time) >= Number(d.current) - Number(days) * 86400000,
  );
  const amount =
    d.values.length === 1
      ? d.values[0]
      : d.values.length
        ? d.values.length + " currencies"
        : "Unavailable";
  const cards = [d.active, d.approvals, d.pending ?? "—", amount];
  const statuses = [
    d.plan ? "Of " + d.plan.limit + " plan slots" : "Current projects",
    "Awaiting decisions",
    "Pending quotations",
    "Approved net",
  ];
  const share = d.quotations.find((q) => q.share !== undefined)?.share;
  return (
    <div
      className={
        "workspace agency-grid console-ui" + (demo ? " miniature" : "")
      }
      id={demo ? undefined : "dashboard"}
    >
      {!demo && (
        <a href="#main" className="skip-link">
          Skip to content
        </a>
      )}
      <Sidebar data={d} demo={demo} planView={planView} settingsView={settingsView} teamView={!!team || !!ownershipOffers} directoryView={scopeDirectory?undefined:directory?.kind??directoryDetail?.kind} scopeView={!!scopeData||!!scopeDirectory} reviewView={reviewView}/>
      <div className="min-w-0">
        <div className="workspace-bar">
          <div className="mobile-nav">
            <Menu
              label="Navigation"
              links={{
                Dashboard: subView ? dashboardHref(d, "#dashboard") : "#dashboard",
                Projects: demo ? "#projects" : directoryHref(d,"projects"),
                ...(!demo?{Clients:directoryHref(d,"clients"),"Scope Agreements":directoryHref(d,"scope-agreements")} : {}),
                Approvals: demo?"#approvals":directoryHref(d,"approvals"),
                "Change Orders": subView ? dashboardHref(d, "#orders") : "#orders",
                Revenue: subView ? dashboardHref(d, "#quotations") : "#quotations",
                "Plan & usage": planHref(d),
                ...(!demo && ["owner", "admin"].includes(d.role) ? {"Organization settings": settingsHref(d), "Team and invitations": teamHref(d)} : {}),
                "Switch workspace": "/select-workspace",
              }}
            >
              <Bars />
            </Menu>
          </div>
          {!demo && (
            <div className="compact-logo">
              <Logo />
            </div>
          )}
          {demo ? (
            <div className="find">
              <Search />
              Search projects, clients, approvals…<kbd>Ctrl K</kbd>
            </div>
          ) : (
            <SearchWorkspace data={d} />
          )}
          <Dialog>
            <DialogTrigger
              className="notice-trigger"
              aria-label="Notifications"
            >
              <Bell />
              {d.notices.length > 0 && <i />}
            </DialogTrigger>
            <DialogContent>
              <DialogTitle>Notifications</DialogTitle>
              {!demo&&d.orgId&&<Link className="action" href={"/agency/notifications?org="+d.orgId}>Open notification inbox</Link>}
              <DialogDescription>
                Recent updates in {d.organization}
              </DialogDescription>
              {d.notices.length ? (
                d.notices.map((n, i) => <p key={i}>{n}</p>)
              ) : (
                <p>No notifications yet.</p>
              )}
            </DialogContent>
          </Dialog>
          {!demo && <ThemeToggle />}
          <DropdownMenu>
            <DropdownMenuTrigger className="menu-trigger">
              <b>
                {d.name
                  .split(/\s+/)
                  .slice(0, 2)
                  .map((n) => n[0])
                  .join("")
                  .toUpperCase()}
              </b>
              <span className="sr-only">Profile</span>
              <ChevronDown />
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem asChild>
                <Link href="/account">Account & appearance</Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href="/select-workspace">Switch workspace</Link>
              </DropdownMenuItem>
              {!demo && <DropdownMenuItem asChild>
                <Link href={teamHref(d)}>Ownership offers</Link>
              </DropdownMenuItem>}
              {!demo && <DropdownMenuItem asChild>
                <Link href={planHref(d)}>Plan &amp; usage</Link>
              </DropdownMenuItem>}
              {!demo && (
                <AuthForm compact action="logout" title="Sign out" menu />
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <div
          role={demo ? undefined : "main"}
          id={demo ? undefined : "main"}
          className="console-body"
        >
          {deliveryContent?deliveryContent:scopeData&&scopeProject&&d.orgId?<ScopeWorkspace orgId={d.orgId} projectId={scopeProject} portal="agency" data={scopeData} canWrite={d.newWorkEligible===true} editInitially={scopeEdit}/> : notifications&&d.orgId?<NotificationInbox orgId={d.orgId} portal="agency" data={notifications}/> : directoryDetail && d.orgId ? <><AgencyDirectoryDetail orgId={d.orgId} detail={directoryDetail} canWrite={d.newWorkEligible===true}/>{participants&&<div className="mt-5 space-y-5"><ProjectParticipants orgId={d.orgId} detail={directoryDetail} data={participants} canWrite={d.newWorkEligible===true} role={d.role}/></div>}</> : directory && d.orgId && directoryIntent ? <AgencyDirectory orgId={d.orgId} data={directory} canWrite={d.newWorkEligible===true} intent={directoryIntent} scopeMode={scopeDirectory}/> : ownershipOffers && d.orgId ? <div className="space-y-5">
            {team ? <TeamInvitations key={d.orgId} orgId={d.orgId} team={team} canInvite={canInvite} canRemove={["trialing","active","grace","expired","cancelled","restricted"].includes(d.entitlement?.state ?? "")} /> : <div className="page-head"><div><h1>Ownership offers</h1><p>Review offers addressed to your account.</p></div></div>}
            <OwnershipTransfers key={"ownership-"+d.orgId} orgId={d.orgId} offers={ownershipOffers} members={team?.eligibleRecipients??[]} owner={d.role==="owner"} canTransfer={canInvite} canCancel={["trialing","active","grace","expired","cancelled","restricted"].includes(d.entitlement?.state ?? "")} />
          </div> : settingsView && d.settings && d.orgId && settingsIntent ? <OrganizationSettingsForm key={d.orgId} orgId={d.orgId} initial={d.settings} intent={settingsIntent} canEdit={!!d.settingsCanEdit} timezones={timezones} logoId={d.organizationLogoId} /> : planView ? <PlanUsage entitlement={d.entitlement} owner={d.role === "owner"} ownerTerm={d.ownerTerm} /> : <>
          <div className="page-head">
            <div>
              <div className="console-heading" role="heading" aria-level={1}>
                {demo ? "Good morning" : "Welcome"}, {d.name.split(" ")[0]}.
              </div>
              <p>
                Here’s what’s happening across your projects at {d.organization}
                .
              </p>
            </div>
            <label className="period">
              <CalendarDays />
              <select
                aria-label="Activity period"
                value={days}
                onChange={(e) => setDays(e.target.value)}
              >
                {[7, 30, 90].map((n) => (
                  <option key={n} value={n}>
                    Last {n} days
                  </option>
                ))}
              </select>
            </label>
            {!demo && ["owner","admin","manager"].includes(d.role) && d.newWorkEligible ? <Link className="action solid" href={directoryHref(d,"projects")}><Plus /> New Project</Link> : <button disabled className="action solid"><Plus /> New Project</button>}
          </div>
          <div className="kpi-grid">
            {metrics.map((title, i) => {
              const Icon = [
                FolderClosed,
                CircleCheck,
                Layers,
                ChartNoAxesColumn,
              ][i];
              return (
                <section
                  key={title}
                  className="panel stat"
                  id={!demo && i === 1 ? "approvals" : undefined}
                >
                  <Icon />
                  <div>
                    {title}
                    <strong className="kpi-value">{cards[i]}</strong>
                    <p>
                      {i === 3 && d.values.length > 1
                        ? d.values.join(" · ")
                        : statuses[i]}
                    </p>
                  </div>
                </section>
              );
            })}
          </div>
          <div className="dashboard-columns">
            <div>
              <div id={demo ? undefined : "projects"}>
                <Data
                  dashboard
                  compact
                  page={{
                    title: "Projects",
                    subtitle:
                      "Track scope, approvals, revisions and revenue for all client projects.",
                    columns: [
                      "Project",
                      "Client",
                      "Approved net",
                      "Accepted",
                      "Approval",
                      "Status",
                    ],
                    rows: d.projects,
                    targets: d.projectTargets,
                  }}
                />
              </div>
              <div id={demo ? undefined : "orders"}>
                <Data
                  dashboard
                  compact
                  page={{
                    title: "Change Orders",
                    subtitle:
                      "Track additional work, scope changes and their revenue impact.",
                    columns: [
                      "Order",
                      "Project",
                      "Description",
                      "Net change",
                      "Status",
                      "Published",
                    ],
                    rows: d.orders,
                  }}
                />
              </div>
            </div>
            <div>
              <section
                className="panel pending"
                id={demo ? undefined : "quotations"}
              >
                {share !== undefined && (
                  <div
                    className="quote-ring"
                    style={{
                      background:
                        "conic-gradient(var(--amber) " +
                        share +
                        "%,var(--neutral-surface) 0)",
                    }}
                    aria-hidden="true"
                  >
                    {share}%
                  </div>
                )}
                <h2>Pending quotations</h2>
                {d.totals.map((t) => (
                  <strong key={t}>{t}</strong>
                ))}
                <p>
                  {d.quotations.length
                    ? "Awaiting approval · Net"
                    : d.totals.length
                      ? "No pending quotations."
                      : "Financial access required."}
                </p>
                {d.quotations.map((q, i) => (
                  <div className="quote-item" key={i}>
                    {q.name}
                    {q.share !== undefined ? " · " + q.share + "%" : ""}
                    <b>{q.amount}</b>
                  </div>
                ))}
              </section>
              <section className="panel activity">
                <h2>Activity Timeline</h2>
                {activities.length ? (
                  activities.map((e, i) => (
                    <div className="event" key={i}>
                      <Clock3 />
                      <div>
                        {e.title}
                        <p>{e.detail}</p>
                      </div>
                      <span>
                        {demo
                          ? e.time
                          : new Date(e.time).toLocaleDateString("en-GB", {
                              day: "numeric",
                              month: "short",
                              timeZone: "UTC",
                            })}
                      </span>
                    </div>
                  ))
                ) : (
                  <p className="py-3">
                    No visible activity in the last {days} days.
                  </p>
                )}
              </section>
            </div>
          </div>
          </>}
        </div>
      </div>
    </div>
  );
}
