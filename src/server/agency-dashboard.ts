import "server-only";
import { sql } from "drizzle-orm";
import { withLocalTransaction } from "./db/local";
import { roleUrl, type Identity } from "./auth";
import { readPrivateFile } from "./db/files";
import { downloadTicket } from "./files/tickets";
import { readOrganizationSettings } from "./db/organization-settings";
import { readAgencyEntitlements } from "./db/entitlements";
import type { AgencyData } from "@/components/agency";

function money(amount: bigint, code: string, precision: number) {
  const absolute = amount < 0n ? -amount : amount;
  const scale = 10n ** BigInt(precision);
  const format = new Intl.NumberFormat(code === "INR" ? "en-IN" : "en-US", {
    style: "currency",
    currency: code,
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });
  return (
    (amount < 0n ? "−" : "") +
    format.format(absolute / scale) +
    (absolute % scale
      ? "." + (absolute % scale).toString().padStart(precision, "0")
      : "")
  );
}
function label(value: string) {
  return value.replaceAll(/[._]/g, " ").replace(/^./, (v) => v.toUpperCase());
}
export async function agencyData(
  user: Identity,
  orgId: string,
  includePlan = false,
  includeSettings = false,
): Promise<AgencyData> {
  return withLocalTransaction(
    roleUrl("business"),
    {
      actorId: user.actorId,
      sessionId: user.sessionId,
      portal: "agency",
      orgId,
    },
    async (tx) => {
      const {
        rows: [org],
      } = await tx.execute<{
        name: string;
        currency: string;
        precision: number;
        role: string;
        logo_id: string | null;
      }>(sql`
 select o.name, o.default_currency as currency,c.exponent as precision,ordyn_private.agency_role(o.id) as role,o.logo_file_id as logo_id
 from organizations o join currencies c on c.code=o.default_currency
 where o.id=${orgId}`);
      const entitlement = await readAgencyEntitlements(
        tx, orgId, org.currency === "INR" ? "india" : "international",
      );
      const logoScope=org.logo_id?{orgId,attachmentId:org.logo_id,portal:"agency" as const}:null;
      const logo=logoScope?await tx.transaction(inner=>readPrivateFile(inner,logoScope)).catch(()=>null):null;
      const organizationLogoUrl=logo&&logoScope?downloadTicket(logoScope,user.actorId,user.sessionId,logo.digest,"inline").url:undefined;
      const settings = includeSettings ? await readOrganizationSettings(tx, orgId) : undefined;
      // Owner-only frozen commercial fields, with no provider references.
      const ownerTerm = includePlan && org.role === "owner" &&
        "mode" in entitlement && entitlement.mode === "paid"
        ? (await tx.execute<{ amount: string; currency: string; exponent: number; cancellation_scheduled: boolean }>(sql`
          select p.amount_minor::text as amount, p.currency_code as currency,
            p.currency_exponent as exponent, s.cancel_at_period_end as cancellation_scheduled
          from subscriptions s
          join subscription_terms t on (t.org_id,t.subscription_id,t.id)=(s.org_id,s.id,s.current_term_id)
          join plan_prices p on (p.plan_version_id,p.id)=(t.plan_version_id,t.price_id)
          where s.org_id=${orgId} and s.status<>'terminated' and t.mode='paid'
            and t.plan_version_id=${entitlement.planVersionId}::uuid
            and t.period_start=${entitlement.periodStart}::timestamptz
            and t.period_end=${entitlement.periodEnd}::timestamptz
        `)).rows[0] : undefined;
      const projectsCounter = "usage" in entitlement
        ? entitlement.usage?.find(counter => counter.metric === "active_projects") : undefined;
      const finance = ["owner", "admin", "manager", "finance"].includes(
        org.role,
      );
      const projects = await tx.execute<{
        id: string;
        title: string;
        client: string;
        status: string;
        currency: string;
        precision: number;
        value: string;
        progress: string | null;
        waiting: number;
        approved: boolean;
      }>(sql`
 select p.id,p.title,c.name as client,p.status,p.currency_code as currency,p.currency_exponent as precision,
 p.effective_scope_id is not null as approved,
 (select coalesce(sum(signed_net),0)::text from commitments where org_id=p.org_id and project_id=p.id) as value,
 (select count(*)::int from review_requests where org_id=p.org_id and project_id=p.id and state='pending' and (expires_at is null or expires_at>now())) as waiting,
 (select count(*) filter(where r.state='accepted')||'/'||nullif(count(*),0)
 from scope_deliverables d join review_obligations r on (r.org_id,r.project_id,r.id)=(d.org_id,d.project_id,d.obligation_id)
 where d.org_id=p.org_id and d.project_id=p.id and d.scope_version_id=p.effective_scope_id and d.required and d.included and r.operative) as progress
 from projects p join clients c on (c.org_id,c.id)=(p.org_id,p.client_id)
 where p.org_id=${orgId} and p.status<>'archived' order by p.updated_at desc,p.id`);
      const orders = finance
        ? (
            await tx.execute<{
              number: number;
              project: string;
              description: string;
              currency: string;
              precision: number;
              amount: string;
              state: string;
              published: string | null;
              project_id: string;
            }>(sql`
 select o.order_number as number,p.title as project,p.id as project_id,left(v.terms,80) as description,v.currency_code as currency,v.currency_exponent as precision,v.net_delta::text as amount,
 case when v.status='pending' and v.expires_at<=now() then 'expired' else v.status end as state,
 to_char(v.published_at at time zone 'UTC','DD Mon YYYY') as published
 from change_orders o join quote_versions v on (v.org_id,v.project_id,v.id)=(o.org_id,o.project_id,o.current_version_id)
 join projects p on (p.org_id,p.id)=(o.org_id,o.project_id) where o.org_id=${orgId} and p.status<>'archived' order by o.updated_at desc,o.id`)
          ).rows
        : [];
      const notices = await tx.execute<{ type: string }>(
        sql`select type from notifications where org_id=${orgId} and recipient_user_id=${user.actorId} and dismissed_at is null order by created_at desc limit 15`,
      );
      const activity = await tx.execute<{
        action: string;
        time: Date;
        detail: string;
      }>(
        sql`select action,occurred_at as time,target_type as detail from audit_events where org_id=${orgId} and occurred_at>=now()-interval '90 days' order by occurred_at desc limit 8`,
      );
      const currencies = new Map<
        string,
        { precision: number; value: bigint; positive: bigint; negative: bigint }
      >();
      const projectQuotes = new Map<
        string,
        { name: string; currency: string; amount: bigint }
      >();
      for (const p of projects.rows) {
        const totals = currencies.get(p.currency) ?? {
          precision: p.precision,
          value: 0n,
          positive: 0n,
          negative: 0n,
        };
        totals.value += BigInt(p.value);
        currencies.set(p.currency, totals);
      }
      if (!currencies.size)
        currencies.set(org.currency, {
          precision: org.precision,
          value: 0n,
          positive: 0n,
          negative: 0n,
        });
      const pending = orders.filter((o) => o.state === "pending");
      for (const o of pending) {
        const amount = BigInt(o.amount),
          key = o.project_id + (amount < 0n ? "-" : "+");
        const totals = currencies.get(o.currency);
        if (!totals) throw Error("Refresh workspace");
        if (amount < 0n) totals.negative += amount;
        else totals.positive += amount;
        projectQuotes.set(key, {
          name: o.project,
          currency: o.currency,
          amount: (projectQuotes.get(key)?.amount ?? 0n) + amount,
        });
      }
      return {
        orgId,
        organizationLogoId:org.logo_id??undefined,
        organizationLogoUrl,
        newWorkEligible: entitlement.features?.newWorkEligible === true,
        ...(includePlan ? { entitlement } : {}),
        ...(settings ? { settings, settingsCanEdit: entitlement.features?.newWorkEligible === true } : {}),
        ...(ownerTerm ? { ownerTerm: {
          price: money(BigInt(ownerTerm.amount), ownerTerm.currency, ownerTerm.exponent),
          currency: ownerTerm.currency,
          cancellationScheduled: ownerTerm.cancellation_scheduled,
        } } : {}),
        name: user.name,
        organization: org.name,
        role: org.role,
        current: String(Date.now()),
        plan: entitlement.state === "active" || entitlement.state === "trialing" || entitlement.state === "grace"
          ? {
              name:
                label(entitlement.planCode) +
                (entitlement.state === "trialing" ? " trial" : entitlement.state === "grace" ? " grace period" : " plan"),
              limit: entitlement.limits.activeProjects,
              recordedProjects: projectsCounter
                ? (BigInt(projectsCounter.committed) + BigInt(projectsCounter.reserved)).toString()
                : undefined,
            }
          : undefined,
        active: projects.rows.filter((p) => p.status !== "completed").length,
        approvals: projects.rows.reduce((n, p) => n + p.waiting, 0),
        pending: finance ? pending.length : null,
        values: finance
          ? [...currencies].map(([code, c]) =>
              money(c.value, code, c.precision),
            )
          : [],
        projectTargets: projects.rows.map(p=>"/agency/projects/"+p.id+"?org="+orgId),
        projects: projects.rows.map((p) => [
          p.title,
          p.client,
          finance ? money(BigInt(p.value), p.currency, p.precision) : "—",
          p.progress ?? "—",
          p.waiting ? "Pending" : p.approved ? "Approved" : "—",
          label(p.status),
        ]),
        orders: orders.map((o) => [
          "CO-" + String(o.number).padStart(3, "0"),
          o.project,
          o.description,
          money(BigInt(o.amount), o.currency, o.precision),
          label(o.state),
          o.published ?? "—",
        ]),
        totals: finance
          ? [...currencies].flatMap(([code, c]) => [
              money(c.positive, code, c.precision),
              ...(c.negative
                ? ["Reductions " + money(c.negative, code, c.precision)]
                : []),
            ])
          : [],
        quotations: [...projectQuotes.values()].map((q) => {
          const c = currencies.get(q.currency)!;
          return {
            name: q.name,
            amount: money(q.amount, q.currency, c.precision),
            share:
              currencies.size === 1 && q.amount > 0n
                ? Number((q.amount * 100n + c.positive / 2n) / c.positive)
                : undefined,
          };
        }),
        activity: activity.rows.map((e) => ({
          title: label(e.action),
          time: new Date(e.time).toISOString(),
          detail: label(e.detail),
        })),
        notices: notices.rows.map((n) => label(n.type)),
      };
    },
  );
}
