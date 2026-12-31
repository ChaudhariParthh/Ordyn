import Link from "next/link";
import type { AgencyEntitlements } from "../server/db/entitlements";

const stateLabels = {
  trialing: "Active trial",
  active: "Active subscription",
  grace: "Grace period",
  expired: "Expired",
  cancelled: "Cancelled",
  restricted: "Restricted",
  terminated: "Terminated",
  unavailable: "Unavailable",
};

function date(value: string) {
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium", timeStyle: "short", timeZone: "UTC",
  }).format(new Date(value)) + " UTC";
}

function quantity(value: string, storage: boolean) {
  const amount = BigInt(value);
  if (!storage) return amount.toLocaleString("en-US");
  // Decimal GB, retain all nine digits of byte precision.
  const remainder = (amount % 1_000_000_000n).toString().padStart(9, "0").replace(/0+$/, "");
  return (amount / 1_000_000_000n).toLocaleString("en-US") + (remainder ? "." + remainder : "") + " GB";
}

export function PlanUsageStatus({ state, retryHref }: { state: "loading" | "error"; retryHref?: string }) {
  return (
    <main className="entry">
      <h1>Plan &amp; usage</h1>
      {state === "loading" ? <p role="status">Loading plan and usage...</p> : <>
        <p role="alert">Plan and usage could not be loaded. Please try again.</p>
        {retryHref && <Link href={retryHref}>Try again</Link>}
        <Link href="/select-workspace">Switch workspace</Link>
      </>}
    </main>
  );
}

export function PlanUsage({ entitlement, owner, ownerTerm }: {
  entitlement?: AgencyEntitlements;
  owner: boolean;
  ownerTerm?: { price: string; currency: string; cancellationScheduled: boolean };
}) {
  const state = entitlement?.state;
  const access = entitlement?.access;
  const hasPlan = entitlement && entitlement.state !== "unavailable" && entitlement.state !== "terminated";
  const plan = hasPlan ? entitlement : null;
  const price = plan?.catalogPrice;
  const resources = plan ? [
    { key: "agency_seats", label: "Agency seats", limit: String(plan.limits.agencySeats), note: "Client collaborators do not use agency seats." },
    { key: "active_projects", label: "Active projects", limit: String(plan.limits.activeProjects), note: "Current recorded project usage." },
    { key: "storage_bytes", label: "Retained storage", limit: plan.limits.storageBytes, note: "Decimal GB (1 GB = 1 billion bytes)." },
    { key: "ai_successes", label: "AI allowance", limit: String(plan.limits.monthlyAi), note: "AI is disabled. The allowance is per subscription period." },
  ] : [];
  return (
    <div className="space-y-5">
      <div className="page-head">
        <div>
          <h1>Plan &amp; usage</h1>
          <p>Your organization's subscription and recorded resource usage.</p>
        </div>
      </div>
      {!plan && (
        <section className="panel p-5" aria-labelledby="plan-unavailable">
          <h2 id="plan-unavailable">{state === "terminated" ? "Subscription terminated" : "Plan unavailable"}</h2>
          <p role="status" className="mt-2">
            {state === "terminated" ? "New work is restricted." : "No valid subscription details are available. Usage and limits cannot be confirmed."}
          </p>
        </section>
      )}
      {plan && (
        <section className="panel p-5" aria-labelledby="current-plan">
          <h2 id="current-plan">Current plan</h2>
          <dl className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            <div><dt>Plan</dt><dd className="mt-1 text-lg font-semibold capitalize">{plan.planCode}</dd></div>
            <div><dt>Subscription state</dt><dd className="mt-1 font-semibold">{stateLabels[plan.state]}</dd></div>
            <div><dt>{plan.mode === "trial" ? "Trial ends" : "Current term ends"}</dt><dd className="mt-1 tabular-nums">{date(plan.periodEnd)}</dd></div>
            <div><dt>Regional catalog price</dt><dd className="mt-1 tabular-nums">{price ? (
              <>{price.currency} {(BigInt(price.monthlyPrice) / 100n).toLocaleString("en-US")}.{(BigInt(price.monthlyPrice) % 100n).toString().padStart(2, "0")} / month ({price.region === "india" ? "India" : "International"})</>
            ) : "Unavailable"}<p className="mt-1 text-sm">Provisional price for the organization's configured currency region. No charge or renewal is implied.</p></dd></div>
            {owner && plan.mode === "paid" && <div><dt>Current term price (owner only)</dt><dd className="mt-1 tabular-nums">{ownerTerm ? ownerTerm.currency + " " + ownerTerm.price + " / month" : "Unavailable"}
              {ownerTerm?.cancellationScheduled && <p className="mt-1 text-sm">Cancellation scheduled at term end.</p>}</dd>
            </div>}
            {plan.mode === "trial" && <div><dt>Trial started</dt><dd className="mt-1">{date(plan.periodStart)}</dd></div>}
            {access?.graceUntil && <div><dt>Grace period ends</dt><dd className="mt-1">{date(access.graceUntil)}</dd></div>}
          </dl>
        </section>
      )}
      {(!plan || !plan.features.newWorkEligible || plan.state === "grace") && (
        <section className="panel p-5" aria-labelledby="access-state">
          <h2 id="access-state">{plan?.state === "grace" ? "Grace period" : "Restricted access"}</h2>
          <p className="mt-2">{plan?.features.newWorkEligible ? "New work remains eligible during the grace period, subject to authorization and capacity." : "New quota-consuming work is unavailable."}</p>
          {access?.restrictedAt && <p>Restriction began {date(access.restrictedAt)}.</p>}
          {access?.canRead && state !== "terminated" && <p>Authorized existing records remain readable under the current access policy.</p>}
          {access?.canExport && <p>Authorized export access is retained{access.exportUntil ? " until " + date(access.exportUntil) : ""}. Export tools are not available yet.</p>}
          {access?.decisionUntil && <p>Eligible pending decisions may be made until {date(access.decisionUntil)}, subject to their own expiry.</p>}
        </section>
      )}
      {plan && (
        <section className="panel p-5" aria-labelledby="usage-heading">
          <h2 id="usage-heading">Resource usage</h2>
          <p className="mt-1 text-sm">Recorded usage includes committed and reserved capacity. Missing counters are unavailable.</p>
          <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
            {resources.map(resource => {
              const counter = plan.usage.find(item => item.metric === resource.key);
              const storage = resource.key === "storage_bytes";
              const used = counter ? BigInt(counter.committed) + BigInt(counter.reserved) : null;
              const limit = BigInt(resource.limit);
              const percent = used === null || limit === 0n ? 0 : Number((used > limit ? limit : used) * 100n / limit);
              return (
                <div key={resource.key} className="rounded-md border border-border p-4 min-w-0">
                  <h3 className="font-semibold">{resource.label}</h3>
                  <p className="mt-2 break-words tabular-nums">
                    {used === null ? "Usage unavailable" : quantity(used.toString(), storage)} / {quantity(resource.limit, storage)}
                  </p>
                  {counter && <><progress aria-label={resource.label + " usage"} aria-valuetext={quantity(used!.toString(), storage) + " of " + quantity(resource.limit, storage)} max={100} value={percent} className="mt-2 h-2 w-full accent-current" />
                    <p className="mt-1 text-sm break-words">{quantity(counter.committed, storage)} committed · {quantity(counter.reserved, storage)} reserved</p>
                    {counter.overLimit && <p className="mt-1 font-medium">Limit exceeded</p>}
                    {!counter.overLimit && counter.remaining === "0" && <p className="mt-1 font-medium">Limit reached</p>}
                  </>}
                  <p className="mt-2 text-sm">{resource.note}</p>
                </div>
              );
            })}
          </div>
        </section>
      )}
      <section className="panel p-5" aria-labelledby="plan-options">
        <h2 id="plan-options">Plan options</h2>
        <p className="mt-2">{owner ? "Subscription checkout and plan changes are not available yet." : "Contact your organization owner or administrator for plan or capacity changes. Only the owner can manage billing."}</p>
        {owner && <Link href="/pricing" className="action mt-3 inline-flex">Compare plans</Link>}
      </section>
    </div>
  );
}
