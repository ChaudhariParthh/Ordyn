"use client";
import { useState } from "react";
import type { PlanDTO } from "../server/db/entitlements";
import Link from "next/link";
import {
  ArrowRight,
  ArrowRightLeft,
  Layers,
  ChartNoAxesColumn,
  CircleCheck,
  ChevronDown,
  Building2,
  Users,
  Menu as Bars,
  Check,
  Plus,
  FileText,
} from "lucide-react";
import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
} from "./ui/accordion";
import { AtelierPullCord } from "./atelier-pull-cord";
import { Logo, Menu } from "./identity";
import { Studio, Stage, ProductModel } from "./studio";
import { AudienceMarquee } from "./audience-marquee";
import { information, PublicInformation, supportEmail, supportPhone, supportTel, type InformationPage } from "./public-information";

const footerGroups = [
  ["Product", [
    ["Overview", "/features"],
    ["Scope Agreements", "/features#scope-agreements"],
    ["Client Approvals", "/features#client-approvals"],
    ["Change Orders", "/features#change-orders"],
    ["Revenue Protection", "/features#revenue-protection"],
    ["Pricing", "/pricing"],
  ]],
  ["Solutions", [
    ["Creative Agencies", "/solutions/branding"],
    ["Digital Studios", "/solutions/web"],
    ["Consultancies", "/solutions/consulting"],
    ["Development Teams", "/solutions/software"],
    ["Marketing Agencies", "/solutions/marketing"],
  ]],
  ["Company", [["About Ordyn", "/about"], ["Contact", "/contact"], ["FAQ", "/#faq"]]],
  ["Trust & Legal", [["Security", "/security"], ["Privacy Policy", "/privacy"], ["Terms of Service", "/terms"]]],
] as const;

function FooterDirectory() {
  return (
    <div className="footer-directory">
      <div className="footer-message">
        <strong>Every commitment counts.</strong>
        <p>Clarity in scope. Confidence in approvals. Control over revenue.</p>
      </div>
      {footerGroups.map(([heading, links]) => (
        <nav key={heading} aria-label={heading}>
          <h2>{heading}</h2>
          {links.map(([label, href]) => (
            <Link href={href} key={href}>{label}</Link>
          ))}
        </nav>
      ))}
      <nav aria-label="Contact and support">
        <h2>Contact &amp; Support</h2>
        <a href={supportTel}>{supportPhone}</a>
        <a href={"mailto:" + supportEmail}>{supportEmail}</a>
      </nav>
    </div>
  );
}

const solutions = {
  "Web development": "web",
  "Software development": "software",
  "Digital marketing": "marketing",
  "Creative & branding": "branding",
  Consulting: "consulting",
  "Video production": "video",
};
const cases = [
  [
    "Another checkout step",
    "Compare a new payment option with the agreed page list. Quote the additional flow before work starts.",
  ],
  [
    "An extra integration",
    "Separate a new integration from a correction to an agreed endpoint. Record its cost and delivery impact.",
  ],
  [
    "Another campaign channel",
    "Check the channels in the brief and get approval for additional creative.",
  ],
  [
    "Another round of concepts",
    "Check the remaining revisions on the identity kit before pricing another round.",
  ],
  [
    "A follow-up workshop",
    "Document the extra session, participants and date in a change order.",
  ],
  [
    "A second cut",
    "Compare the edit with the approved runtime and revision allowance before quoting a separate cut.",
  ],
];
const steps = [
  [
    "Define scope",
    "Set deliverables and exclusions.",
    "Scope Agreements",
    "Create versioned project scopes with clear deliverables.",
    Layers,
  ],
  [
    "Get approvals",
    "Get client sign-off.",
    "Approvals",
    "Track decisions against the exact version reviewed.",
    CircleCheck,
  ],
  [
    "Manage changes",
    "Track revisions and requests.",
    "Revisions & Change Requests",
    "Check revision limits and turn extra work into quotes.",
    ArrowRightLeft,
  ],
  [
    "Protect revenue",
    "Track value and payments.",
    "Revenue Reporting",
    "Compare approved, invoiced and collected amounts.",
    ChartNoAxesColumn,
  ],
] as const;
type Catalog = { international: PlanDTO[]; india: PlanDTO[] } | null;
const planDescriptions = {
  starter: "For small agencies.",
  growth: "For growing teams.",
  scale: "For established agencies at scale.",
};
function planName(code: PlanDTO["planCode"]) {
  return code[0].toUpperCase() + code.slice(1);
}
function storageLabel(bytes: string) {
  const count = BigInt(bytes);
  const remainder = (count % 1_000_000_000n).toString().padStart(9, "0").replace(/0+$/, "");
  return (count / 1_000_000_000n).toString() + (remainder ? "." + remainder : "") + " GB file storage";
}
function priceLabel(plan: PlanDTO) {
  const amount = BigInt(plan.monthlyPrice);
  const scale = 10n ** BigInt(plan.exponent);
  const remainder = amount % scale;
  return new Intl.NumberFormat(plan.currency === "INR" ? "en-IN" : "en-US", {
    style: "currency", currency: plan.currency, maximumFractionDigits: 0,
    minimumFractionDigits: 0,
  }).format(amount / scale) + (remainder ? "." + remainder.toString().padStart(plan.exponent, "0") : "");
}
const faq = [
  [
    "What does Ordyn do?",
    "Ordyn records scope, approvals and revisions so you can quote additional work and track approved, invoiced and collected amounts separately.",
  ],
  [
    "Who is Ordyn for?",
    "Agencies and service firms that deliver projects against an agreed scope. Client collaborators are included without using paid agency seats.",
  ],
  [
    "How does the free trial work?",
    "Try Growth limits for 14 days. No card is required. Paid billing will require a separate owner decision; checkout is unavailable during local testing.",
  ],
  [
    "Can I change plans later?",
    "Plan changes are planned for owners through verified billing. A downgrade takes effect at renewal, with new capacity blocked when usage exceeds the new limits. Paid billing is unavailable during local testing.",
  ],
];
function Actions() {
  return (
    <div className="studio-actions">
      <Link className="action copper" href="/signup">
        Get started
      </Link>
      <Link className="action" href="/features">
        Explore product
      </Link>
    </div>
  );
}
function Landing({ paused, catalog }: { paused: boolean; catalog: Catalog }) {
  return (
    <Studio paused={paused}>
      <section className="intro">
        <div className="pitch">
          <h1>
            Every
            <br />
            commitment
            <br />
            <em>counts.</em>
          </h1>
          <p>
            Define the scope. Align your clients.
            <br />
            Protect the value of your work.
          </p>
          <Actions />
        </div>
        <Stage />
        <AudienceMarquee paused={paused} />
      </section>
      <section className="darkroom" id="workflow">
        <div className="flow-intro">
          <h2>From scope to revenue, in control.</h2>
          <p>
            Keep work, approvals, changes and revenue connected, so every
            project stays aligned and commercially sound.
          </p>
        </div>
        <div className="shots">
          {[
            "Scope Agreement",
            "Client Approval",
            "Change Order",
            "Revenue Overview",
          ].map((name, i) => (
            <div className="shot" key={name}>
              <div className="shot-label">{name}</div>
              <div className="product-card">
                <div>
                  <span className="lockup reverse" />
                  <Layers />
                  <CircleCheck />
                  <ChartNoAxesColumn />
                </div>
                <div>
                  <strong>{name}</strong>
                  {i === 0 ? (
                    <>
                      {["Strategy", "Creative", "Development", "Launch"].map(
                        (x, j) => (
                          <div className="scope-item" key={x}>
                            <Check style={{ opacity: j === 3 ? 0 : 1 }} />
                            {x}
                          </div>
                        ),
                      )}
                    </>
                  ) : i === 1 ? (
                    <>
                      <p>Review and approve the scope.</p>
                      <hr />
                      <hr />
                      <hr />
                      <span className="state" data-status="Approved">
                        <CircleCheck />
                        Approved
                      </span>
                    </>
                  ) : i === 2 ? (
                    <>
                      <div className="scope-item">
                        <Plus />
                        Add landing page
                      </div>
                      <div className="scope-item">
                        <Plus />
                        Update timeline
                      </div>
                      <span className="state" data-status="Pending">
                        Pending approval
                      </span>
                    </>
                  ) : (
                    <>
                      <p>Approved net value</p>
                      <div className="bars">
                        {[13, 28, 22, 52, 65, 91].map((v) => (
                          <i key={v} style={{ height: v + "%" }} />
                        ))}
                      </div>
                    </>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
        <small>Illustrative data</small>
      </section>
      <section className="showcase">
        <h2>Two focused portals. One aligned workflow.</h2>
        <div>
          {["Agency", "Client"].map((name, i) => (
            <Link
              className="portal-shot"
              href={"/preview/" + name.toLowerCase() + "/dashboard"}
              key={name}
            >
              <div>
                <h3>{name} workspace</h3>
                <p>
                  {i
                    ? "Review scope, give approvals, and track changes and project status in a simple, focused space."
                    : "Define scope, manage approvals, handle changes and track revenue across your work."}
                </p>
              </div>
              <div>
                <ProductModel client={!!i} />
                <small>Illustrative data</small>
              </div>
            </Link>
          ))}
        </div>
      </section>
      <Pricing full={false} catalog={catalog} />
      <section className="faq rule" id="faq">
        <div>
          <h2>Frequently asked questions.</h2>
          <p>Quick answers to common questions about Ordyn.</p>
        </div>
        <Accordion type="single" collapsible>
          {faq.map(([q, a]) => (
            <AccordionItem key={q} value={q}>
              <AccordionTrigger>{q}</AccordionTrigger>
              <AccordionContent>{a}</AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </section>
      <section className="closing">
        <canvas className="closing-light" aria-hidden="true" />
        <h2>
          Turn clear commitments into
          <br /> consistent revenue.
        </h2>
        <Actions />
      </section>
    </Studio>
  );
}
function Pricing({ full, catalog }: { full: boolean; catalog: Catalog }) {
  const [india, set] = useState(false);
  const plans = catalog?.[india ? "india" : "international"] ?? [];
  const otherPlans = catalog?.[india ? "international" : "india"] ?? [];
  return (
    <section className="price-band rule" id="pricing">
      <div>
        <h2>Simple, flexible pricing for growing agencies.</h2>
        <p>
          14-day Growth trial.
          <br />
          No credit card required.
          <br />
          Provisional monthly prices. Paid checkout unavailable.
        </p>
        <select
          aria-label="Billing region"
          value={india ? "IN" : "US"}
          onChange={(e) => set(e.target.value === "IN")}
        >
          <option value="US">International · USD</option>
          <option value="IN">India · INR</option>
        </select>
        {!full && (
          <Link className="block underline" href="/pricing">
            Compare provisional plans
          </Link>
        )}
      </div>
      {plans.length === 0 && <article>
        <p role="status">Current pricing is unavailable. Please try again later.</p>
        <Link className="action" href="/signup">Explore the free trial</Link>
      </article>}
      {plans.map(plan => {
        const other = otherPlans.find(item => item.planVersionId === plan.planVersionId);
        const name = planName(plan.planCode);
        return (
          <article key={plan.planVersionId}>
            <h3>{name}</h3>
            <span className="plan-summary">{planDescriptions[plan.planCode]}</span>
            <p><b>{priceLabel(plan)}</b> / month</p>
            {other && <span>{priceLabel(other)} / month ({india ? "International" : "India"})</span>}
            {full && (
              <ul>
                {[
                  plan.limits.activeProjects + " active projects",
                  plan.limits.agencySeats + " agency members",
                  storageLabel(plan.limits.storageBytes),
                  "Client collaborators included",
                  "Planned scope, revisions & approvals",
                  "Planned reports & authorized exports",
                  plan.limits.monthlyAi.toLocaleString("en-US") + " AI analyses/month if enabled",
                ].map(x => <li key={x}><Check />{x}</li>)}
              </ul>
            )}
            <Link className={"action " + (plan.planCode === "growth" ? "copper" : "")}
              href={"/signup?plan=" + name + "&region=" + (india ? "IN" : "US")}>
              Start free trial
            </Link>
          </article>
        );
      })}
    </section>
  );
}
export function Marketing({
  page = "",
  segment,
  catalog = null,
}: {
  page?: string;
  segment?: string;
  catalog?: Catalog;
}) {
  const [paused] = useState(false);
  const home = !page,
    product = page === "features";
  const info = Object.hasOwn(information, page) ? page as InformationPage : undefined;
  return (
    <div className="marketing">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <div className={home ? "paper home" : "paper"}>
        <header>
          <Logo />
          <nav>
            <Menu
              links={{
                Features: "/features",
                Workflow: "/#workflow",
                "Agency Portal": "/preview/agency/dashboard",
                "Client Portal": "/preview/client/dashboard",
              }}
            >
              Product <ChevronDown />
            </Menu>
            <Menu
              links={{
                "All solutions": "/solutions",
                ...Object.fromEntries(
                  Object.entries(solutions).map(([label, k]) => [
                    label,
                    "/solutions/" + k,
                  ]),
                ),
              }}
            >
              Solutions <ChevronDown />
            </Menu>
            <Link href="/pricing">Pricing</Link>
          </nav>
          <Link className="action signin" href="/login">
            Sign in
          </Link>
          <Link className="action copper" href="/signup">
            Get started
          </Link>
          {home && <AtelierPullCord />}
          <div className="mobile-nav">
            <Menu
              label="Navigation"
              links={{
                Product: "/features",
                Solutions: "/solutions",
                Pricing: "/pricing",
                "Sign in": "/login",
                FAQ: "/#faq",
              }}
            >
              <Bars />
            </Menu>
          </div>
        </header>
        <main id="main">
          {home ? (
            <Landing paused={paused} catalog={catalog} />
          ) : (
            <section className="detail">
              <small>Ordyn · {page}</small>
              <h1>
                {Object.entries(solutions).find(
                  ([, slug]) => slug === segment,
                )?.[0] ??
                  (info ? information[info].title : (
                    {
                      features: "From scope to sign-off.",
                      solutions: "How agencies use Ordyn",
                      pricing: "Compare plans",
                      terms: "Terms of service",
                      privacy: "Privacy policy",
                    } as Record<string, string>
                  )[page])}
              </h1>
              {info && <PublicInformation page={info} />}
              {(product || page === "solutions") && <p>Planned MVP workflows. Product demonstrations use illustrative data; account access and the card-free trial are available for local testing.</p>}
              {page === "pricing" && (
                <p>
                  Provisional monthly prices. Optional AI is disabled by
                  default.
                </p>
              )}
              {page === "solutions" && (
                <>
                  <div className="cases">
                    {Object.entries(solutions).map(
                      ([label, key], i) =>
                        (!segment || segment === key) && (
                          <Link
                            key={key}
                            href={segment ? "/solutions" : "/solutions/" + key}
                          >
                            <small>{label}</small>
                            <h3>{cases[i][0]}</h3>
                            {cases[i][1]}
                            <ArrowRight />
                          </Link>
                        ),
                    )}
                  </div>
                  <Link className="action copper" href="/signup">
                    Get started <ArrowRight />
                  </Link>
                </>
              )}
            </section>
          )}
          {product && (
            <>
              <section className="workflow rule" id="workflow">
                <div>
                  <small>The workflow</small>
                  <h2>From scope to revenue, in control.</h2>
                </div>
                <p>
                  Keep projects aligned, changes documented and revenue
                  protected with a clear, structured workflow.
                </p>
                {steps.map(([title, text], i) => (
                  <article key={title}>
                    <h3>0{i + 1}</h3>
                    <b>{title}</b>
                    {text}
                    {i < 3 && <ArrowRight />}
                  </article>
                ))}
              </section>
              <section className="capabilities rule">
                {steps.map(([, , name, text, Icon], index) => (
                  <div key={name} id={["scope-agreements", "client-approvals", "change-orders", "revenue-protection"][index]}>
                    <Icon />
                    <h3>{name}</h3>
                    {text}
                  </div>
                ))}
              </section>
              <section className="portals rule">
                <div>
                  <small>Built for collaboration</small>
                  <h2>
                    Two focused portals.
                    <br />
                    One aligned workflow.
                  </h2>
                </div>
                {(["Agency", "Client"] as const).map((name, i) => (
                  <Link
                    key={name}
                    href={"/preview/" + name.toLowerCase() + "/dashboard"}
                  >
                    {i ? <Users /> : <Building2 />}
                    <h3>{name} Portal</h3>
                    {i
                      ? "Review scope, give feedback and approve changes in one place."
                      : "Manage clients, scope, approvals, revenue and your team from a single workspace."}
                    <ArrowRight />
                  </Link>
                ))}
              </section>
              <section className="practice">
                <div className="sheet">
                  <div>
                    <b>
                      <FileText /> Scope Agreement
                    </b>
                    <span>v1.2 · Approved</span>
                    {[
                      ["Deliverables", "8 items"],
                      ["Homepage revisions", "2 rounds"],
                      ["Exclusions", "5 items"],
                      ["Project value", "₹6,50,000"],
                    ].map(([k, v]) => (
                      <p key={k}>
                        {k}
                        <b>{v}</b>
                      </p>
                    ))}
                    <aside>
                      Scope Agreement
                      <hr />
                      <hr />
                      <hr />
                      <hr />
                      <hr />
                    </aside>
                  </div>
                </div>
                <div>
                  <small>In practice · Illustrative data</small>
                  <h2>
                    Clear scope. Fewer disputes.
                    <br />
                    Healthier margins.
                  </h2>
                  <p>
                    Keep every agreement, approval and change in one place with
                    a complete, auditable history.
                  </p>
                </div>
              </section>
            </>
          )}
          {page === "pricing" && <Pricing full catalog={catalog} />}
        </main>
        <footer className="rule">
          <Logo />

          <Link href="/features">Product</Link>
          <Link href="/solutions">Solutions</Link>
          <Link href="/pricing">Pricing</Link>
          <Link href="/#faq">FAQ</Link>
          <Link href="/login">Sign in</Link>
          <Link className="action copper" href="/signup">
            Get started
          </Link>
          <FooterDirectory />
        </footer>
        <div className="policies">
          {home && (
            <>
              <span className="demo-disclosure">
                Product previews contain illustrative data. Core project workflows are planned for the MVP.
              </span>
            </>
          )}
          <span className="footer-copyright">© {new Date().getFullYear()} Ordyn. All rights reserved.</span>
          <Link href="/privacy">Privacy Policy</Link>
          <Link href="/terms">Terms of Service</Link>
        </div>
      </div>
    </div>
  );
}
