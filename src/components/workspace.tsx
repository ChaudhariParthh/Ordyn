"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  ChevronDown,
  Search,
  Bell,
  CalendarDays,
  Plus,
  Menu as Bars,
  FolderClosed,
  CircleCheck,
  Layers,
  ChartNoAxesColumn,
  FileText,
  Clock3,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogTrigger,
  DialogTitle,
  DialogDescription,
  DialogClose,
} from "./ui/dialog";
import { Logo, Menu } from "./identity";
import { metrics, figures, sections } from "./illustrations";
import type { Pages, Screen } from "./screens";

import { Data } from "./records";
import { SlidingIndicator } from "./sliding-indicator";
import { useSelectedLayoutSegment } from "next/navigation";
import type { ReactNode } from "react";
function Find({ pages }: { pages: Pages }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [query, set] = useState("");
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        trigger.current?.click();
      }
    };
    document.addEventListener("keydown", shortcut);
    return () => document.removeEventListener("keydown", shortcut);
  }, []);
  const matches = Object.entries(pages).filter(([, p]) =>
    (p.title + " " + p.subtitle)
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  return (
    <Dialog>
      <DialogTrigger
        ref={trigger}
        className="find"
        aria-label="Search projects, clients, approvals… Ctrl K"
        aria-keyshortcuts="Control+k Meta+k"
      >
        <Search />
        <span>Search projects, clients, approvals…</span>
        <kbd>Ctrl K</kbd>
      </DialogTrigger>
      <DialogContent>
        <DialogTitle>Search workspace</DialogTitle>
        <DialogDescription>Illustrative screens and projects</DialogDescription>
        <input
          type="search"
          aria-label="Search"
          className="control"
          value={query}
          onChange={(e) => set(e.target.value)}
        />
        <div className="grid max-h-[45vh] overflow-auto">
          {matches.map(([key, p]) => (
            <DialogClose asChild key={key}>
              <Link
                className="p-3 hover:text-ring focus-visible:-outline-offset-2"
                href={key}
                onClick={() => set("")}
              >
                {p.title}
              </Link>
            </DialogClose>
          ))}
          {!matches.length && (
            <p role="status">No results. Try another name.</p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
function Dashboard({ pages, client }: { pages: Pages; client: boolean }) {
  const [days, set] = useState("30");
  const timeline = [
    ["Approval requested", "Homepage · v2", "24 Dec", "review", Clock3],
    [
      "Change order raised",
      "Maple CRM Integration · +₹1,20,000",
      "24 Dec",
      "order0",
      Layers,
    ],
    [
      "Quotation sent",
      "Barton Brand System · +₹75,000",
      "22 Dec",
      "order1",
      FileText,
    ],
    [
      "Change order approved",
      "Orion Website Redesign · CO-005",
      "20 Dec",
      "order2",
      CircleCheck,
    ],
    [
      "Scope approved",
      "Orion Website Redesign · v1",
      "16 Dec",
      "original",
      CircleCheck,
    ],
  ] as const;
  if (client)
    return (
      <>
        <div className="page-head">
          <div>
            <h1>Welcome, Mira.</h1>
            <p>Review the latest submissions from Nexora Agency.</p>
          </div>
        </div>
        <Data page={pages.approvals} compact />
        <Data page={pages.projects} compact />
        <Data page={pages.history} compact />
      </>
    );
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Good morning, Parth.</h1>
          <p>Here’s what’s happening across your projects at Nexora Agency.</p>
        </div>
        <label className="period">
          <CalendarDays />
          <select
            aria-label="Activity period"
            value={days}
            onChange={(e) => set(e.target.value)}
          >
            {[7, 30, 90].map((n) => (
              <option key={n} value={n}>
                Last {n} days
              </option>
            ))}
          </select>
        </label>
        <Link className="action solid" href="new-project">
          <Plus /> New Project
        </Link>
      </div>
      <div className="kpi-grid">
        {metrics.map((title, i) => {
          const Icon = [FolderClosed, CircleCheck, Layers, ChartNoAxesColumn][
            i
          ];
          return (
            <Link
              className="panel stat"
              key={title}
              href={["projects", "approvals", "orders", "revenue"][i]}
            >
              <Icon />
              <div>
                {title}
                <strong className="kpi-value">{figures[i]}</strong>
                <p>
                  {
                    [
                      "4 of 50 plan slots",
                      "1 submission · 2 quotes",
                      "₹1,95,000 pending",
                      "Approved net · INR",
                    ][i]
                  }
                </p>
              </div>
            </Link>
          );
        })}
      </div>
      <div className="dashboard-columns">
        <div>
          <Data page={pages.projects} compact />
          <Data page={pages.orders} compact />
        </div>
        <div>
          <section className="panel pending">
            <div className="quote-ring" aria-hidden="true">
              62%
            </div>
            <h2>Pending quotations</h2>
            <strong>₹1,95,000</strong>
            <p>Awaiting approval · INR net</p>
            <Link href="order0">
              Maple CRM · 62% <b>+₹1,20,000</b>
            </Link>
            <Link href="order1">
              Barton Brand · 38% <b>+₹75,000</b>
            </Link>
          </section>
          <section className="panel activity">
            <Link href="audit">
              View all <ArrowRight />
            </Link>
            <h2>Activity Timeline</h2>
            {timeline
              .filter((_, i) => days !== "7" || i < 4)
              .map(([title, text, date, target, Icon]) => (
                <Link href={target} key={title}>
                  <Icon />
                  <div>
                    {title}
                    <p>{text}</p>
                  </div>
                  <span>{date}</span>
                </Link>
              ))}
          </section>
        </div>
      </div>
    </>
  );
}

function Detail({ page }: { page: Screen }) {
  return (
    <>
      <div className="page-head">
        <div>
          <h1>{page.title}</h1>
          <p>{page.subtitle}</p>
        </div>
        {Object.entries(page.links ?? {}).map(([label, key], i) => (
          <Link className={i ? "action" : "action solid"} key={key} href={key}>
            {label}
          </Link>
        ))}
      </div>

      {page.facts && (
        <dl className="panel facts">
          {Object.entries(page.facts).map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {page.columns && <Data page={page} />}
      {(page.fields || page.actions) && (
        <fieldset className="panel editor">
          <legend>Preview only · Actions unavailable</legend>
          {page.fields?.map((f) => (
            <label key={f}>
              {f}
              {/notes|feedback|reason|requested change|assessment|criteria/i.test(
                f,
              ) ? (
                <textarea disabled rows={3} />
              ) : (
                <input
                  disabled
                  type={
                    /password/i.test(f)
                      ? "password"
                      : /date|expiry/i.test(f)
                        ? "date"
                        : /file |^logo/i.test(f)
                          ? "file"
                          : "text"
                  }
                />
              )}
            </label>
          ))}
          <div>
            {page.actions?.map((a) =>
              /approve|accept|reject|publish|withdraw|reverse|cancel|confirm|transfer/i.test(
                a,
              ) ? (
                <Dialog key={a}>
                  <DialogTrigger className="action">
                    Preview · {a}
                  </DialogTrigger>
                  <DialogContent>
                    <DialogTitle>{a}</DialogTitle>
                    <DialogDescription>
                      {page.title} · {page.subtitle}
                    </DialogDescription>
                    <p>
                      Illustrative confirmation only. No decision or change will
                      be recorded.
                    </p>
                    <button className="action" disabled>
                      {a}
                    </button>
                  </DialogContent>
                </Dialog>
              ) : (
                <button key={a} disabled className="action">
                  {a}
                </button>
              ),
            )}
          </div>
        </fieldset>
      )}
    </>
  );
}
export function Workspace({
  client,
  pages,
  children,
}: {
  client: boolean;
  pages: Pages;
  children: ReactNode;
}) {
  const screen = useSelectedLayoutSegment() ?? "dashboard";
  const agencyGroups: Record<string, string> = {
    "new-project": "projects",
    "edit-project": "projects",
    "new-client": "clients",
    contact: "clients",
    authority: "clients",
    agreement: "scope",
    versions: "scope",
    original: "scope",
    "edit-scope": "scope",
    "scope-preview": "scope",
    deliverables: "projects",
    submit: "projects",
    revisions: "projects",
    review: "approvals",
    decision: "approvals",
    revision: "approvals",
    requests: "orders",
    "new-request": "orders",
    "new-order": "orders",
    "quote-preview": "orders",
    "order-history": "orders",
    financials: "revenue",
    ledger: "revenue",
    record: "revenue",
    subscription: "settings",
    audit: "settings",
  };
  const clientGroups: Record<string, string> = {
    dashboard: "projects",
    scope: "agreement",
    versions: "agreement",
    original: "agreement",
    "scope-review": "agreement",
    review: "deliverables",
    revision: "deliverables",
    decision: "approvals",
    orders: "requests",
    "new-request": "requests",
    "quote-review": "requests",
  };
  const selected = /^project\d+$/.test(screen)
    ? client
      ? "project0"
      : "projects"
    : /^order\d+$/.test(screen)
      ? client
        ? "requests"
        : "orders"
      : ((client ? clientGroups[screen] : agencyGroups[screen]) ?? screen);
  const nav = Object.fromEntries(sections.map(([title, key]) => [title, key]));
  const clientNav = {
    Projects: "projects",
    Reviews: "approvals",
    Overview: "project0",
    Scope: "agreement",
    Deliverables: "deliverables",
    Changes: "requests",
    History: "history",
  };
  const workspace = (
    <Menu
      links={{ "Nexora Agency · Example": "dashboard", "Exit preview": "/" }}
    >
      <b>N</b>
      <span className="sr-only">Workspace selector</span>
      <span>
        Nexora Agency<small>Agency Workspace</small>
      </span>
      <ChevronDown />
    </Menu>
  );
  return (
    <div className={"workspace " + (client ? "customer" : "agency-grid")}>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      {!client && (
        <aside className="agency-sidebar">
          <Logo reverse />
          {workspace}
          <nav>
            {sections.map(([title, key, Icon]) => (
              <Link
                key={key}
                aria-current={
                  key === selected
                    ? key === screen
                      ? "page"
                      : "location"
                    : undefined
                }
                href={key}
              >
                <Icon />
                {title}
                {key === "approvals" && <b>3</b>}
              </Link>
            ))}
            <SlidingIndicator active={selected} vertical />
          </nav>
          <div className="usage">
            Active Projects <span>4 / 50</span>
            <progress aria-label="Active projects" value="4" max="50" />
            Growth Plan<Link href="subscription">Manage →</Link>
          </div>
        </aside>
      )}
      <div className="min-w-0">
        <header className="workspace-bar">
          <div className="mobile-nav">
            <Menu
              label="Navigation"
              links={
                client
                  ? { Dashboard: "dashboard", ...clientNav }
                  : { ...nav, Subscription: "subscription" }
              }
            >
              <Bars />
            </Menu>
          </div>
          {client ? (
            <>
              <Logo />
              <Menu
                links={{
                  "Orion Website Redesign": "project0",
                  "Assigned projects": "projects",
                }}
              >
                Orion <ChevronDown />
              </Menu>
            </>
          ) : (
            <>
              <div className="compact-logo">
                <Logo />
              </div>
              <Find pages={pages} />
            </>
          )}
          <span className="preview-note">Illustrative data</span>
          <Link href="notifications" aria-label="Notifications, unread">
            <Bell />
          </Link>
          <Menu
            label={client ? "MS Profile" : "PC Profile"}
            links={{
              Account: "account",
              Dashboard: "dashboard",
              "Exit preview": "/",
            }}
          >
            <b>{client ? "MS" : "PC"}</b>
            <ChevronDown />
          </Menu>
        </header>
        {client && (
          <nav className="client-nav">
            {Object.entries(clientNav).map(([label, key]) => (
              <Link
                key={key}
                href={key}
                aria-current={
                  selected === key
                    ? screen === key
                      ? "page"
                      : "location"
                    : undefined
                }
              >
                {label}
              </Link>
            ))}
            <SlidingIndicator active={selected} underline />
          </nav>
        )}
        <main id="main">{children}</main>
      </div>
    </div>
  );
}
export function PreviewContent({
  client,
  pages,
  screen,
}: {
  client: boolean;
  pages: Pages;
  screen: string;
}) {
  return screen === "dashboard" ? (
    <Dashboard client={client} pages={pages} />
  ) : (
    <Detail key={screen} page={pages[screen]} />
  );
}
