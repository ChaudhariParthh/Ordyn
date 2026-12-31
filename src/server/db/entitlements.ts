import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { minorUnits } from "./money";

type Executor = {
  execute(statement: SQL): PromiseLike<{ rows: readonly Record<string, unknown>[] }>;
};
const regionSchema = z.enum(["india", "international"]);
export type BillingRegion = z.infer<typeof regionSchema>;
const planCode = z.enum(["starter", "growth", "scale"]);
const amount = z.string().regex(/^(0|[1-9][0-9]{0,19})$/);
const stamp = z.preprocess(value => {
  // Raw PostgreSQL timestamptz fields use a space and may omit offset minutes.
  if (typeof value !== "string") return value;
  return value.replace(/^(\d{4}-\d{2}-\d{2}) /, "$1T")
    .replace(/([+-]\d{2})$/, "$1:00");
}, z.union([z.date(), z.iso.datetime({ offset: true })])).transform(value =>
  new Date(value).toISOString()
);
const limitsSchema = z.object({
  active_seat_limit: z.number().int().nonnegative(),
  active_project_limit: z.number().int().nonnegative(),
  storage_bytes_limit: amount,
  monthly_ai_limit: z.number().int().nonnegative(),
});
export const trialPolicy = {
  trialDays: 14,
  trialPlan: "growth",
  cardRequiredForTrial: false,
  clientCollaboratorsIncluded: true,
} as const;
const catalogRow = limitsSchema.extend({
  plan_code: planCode,
  plan_version_id: z.uuid(),
  price_id: z.uuid(),
  price_revision: z.number().int().positive(),
  region: regionSchema,
  currency_code: z.enum(["INR", "USD"]),
  currency_exponent: z.literal(2),
  amount_minor: amount,
  period: z.literal("monthly"),
  effective_from: stamp,
}).refine(row => row.currency_code === (row.region === "india" ? "INR" : "USD"));

function limits(row: z.infer<typeof limitsSchema>) {
  return {
    agencySeats: row.active_seat_limit,
    activeProjects: row.active_project_limit,
    storageBytes: row.storage_bytes_limit,
    monthlyAi: row.monthly_ai_limit,
  };
}

export async function readPublishedCatalog(db: Executor, region: BillingRegion) {
  const requestedRegion = regionSchema.parse(region);
  const { rows } = await db.execute(sql`
    SELECT * FROM published_prices WHERE region=${requestedRegion}
    ORDER BY active_project_limit,plan_code
  `);
  const parsed = z.array(catalogRow).parse(rows);
  if (new Set(parsed.map(row => row.plan_code)).size !== parsed.length)
    throw Error("Ambiguous published catalog");
  return parsed.map(row => ({
    planCode: row.plan_code,
    planVersionId: row.plan_version_id,
    priceId: row.price_id,
    priceRevision: row.price_revision,
    region: row.region,
    currency: row.currency_code,
    exponent: row.currency_exponent,
    monthlyPrice: minorUnits(row.amount_minor),
    period: row.period,
    limits: limits(row),
    ...trialPolicy,
    effectiveFrom: row.effective_from,
  }));
}
export type PlanDTO = Awaited<ReturnType<typeof readPublishedCatalog>>[number];

const metricSchema = z.enum(["agency_seats", "active_projects", "storage_bytes", "ai_successes"]);
const counterSchema = z.object({
  metric: metricSchema,
  committed: amount,
  reserved: amount,
  periodStart: stamp.nullable(),
  periodEnd: stamp.nullable(),
});
const summarySchema = limitsSchema.extend({
  plan_code: planCode,
  plan_version_id: z.uuid(),
  status: z.enum(["trialing", "active", "past_due", "restricted", "cancelled"]),
  mode: z.enum(["trial", "paid"]),
  period_start: stamp,
  period_end: stamp,
  usage: z.array(counterSchema),
});
const metricLimits = {
  agency_seats: "agencySeats",
  active_projects: "activeProjects",
  storage_bytes: "storageBytes",
  ai_successes: "monthlyAi",
} as const;

const lifecycleSchema = z.object({
  state: z.enum(["trialing", "active", "grace", "expired", "cancelled", "restricted", "terminated", "unavailable"]),
  new_work: z.boolean(),
  grace_until: stamp.nullable(),
  restriction_started_at: stamp.nullable(),
  decision_until: stamp.nullable(),
  export_until: stamp.nullable(),
  can_read: z.literal(true),
  can_export: z.boolean(),
  can_manage_billing: z.boolean(),
}).refine(policy => !policy.new_work || ["trialing", "active", "grace"].includes(policy.state));

export function resolveEntitlementSummary(row: unknown, databaseTime: Date, lifecycleRow: unknown) {
  const lifecycle = lifecycleSchema.safeParse(lifecycleRow);
  const parsed = summarySchema.safeParse(row);
  if (!lifecycle.success) return { state: "unavailable" } as const;
  const policy = lifecycle.data;
  const access = {
    canRead: policy.can_read,
    canExport: policy.can_export,
    canManageBilling: policy.can_manage_billing,
    graceUntil: policy.grace_until,
    restrictedAt: policy.restriction_started_at,
    decisionUntil: policy.decision_until,
    exportUntil: policy.export_until,
  };
  if (policy.state === "terminated") return { state: "terminated", access } as const;
  if (!parsed.success || policy.state === "unavailable") return { state: "unavailable", access } as const;
  const term = parsed.data;
  const start = Date.parse(term.period_start);
  const end = Date.parse(term.period_end);
  const now = databaseTime.getTime();
  if (!Number.isFinite(now) || start >= end || start > now ||
      (term.mode === "trial" && (term.plan_code !== trialPolicy.trialPlan ||
        end - start !== trialPolicy.trialDays * 86400000)) ||
      (term.status === "trialing" && term.mode !== "trial") ||
      (term.status === "active" && term.mode !== "paid") ||
      (policy.state === "trialing" && (term.status !== "trialing" || now >= end)) ||
      (policy.state === "active" && (term.status !== "active" || now >= end)) ||
      (policy.state === "grace" && (term.status !== "past_due" || term.mode !== "paid" ||
        !policy.grace_until || Date.parse(policy.grace_until) <= now)) ||
      new Set(term.usage.map(counter => counter.metric)).size !== term.usage.length) {
    return { state: "unavailable", access } as const;
  }
  const resourceLimits = limits(term);
  const state = policy.state;
  const usage = term.usage.map(counter => {
    const limit = BigInt(resourceLimits[metricLimits[counter.metric]]);
    const total = BigInt(counter.committed) + BigInt(counter.reserved);
    return {
      ...counter,
      limit: limit.toString(),
      remaining: (total > limit ? 0n : limit - total).toString(),
      overLimit: total > limit,
    };
  });
  return {
    state,
    access,
    planCode: term.plan_code,
    planVersionId: term.plan_version_id,
    subscriptionStatus: term.status,
    mode: term.mode,
    periodStart: term.period_start,
    periodEnd: term.period_end,
    limits: resourceLimits,
    usage,
    clientCollaboratorsIncluded: true,
    // Plan eligibility flags are not domain or project authorization.
    features: {
      newWorkEligible: policy.new_work,
      scopeAndApprovals: true,
      revenueReports: true,
      auditHistory: true,
      authorizedExports: policy.can_export,
      aiEnabled: false,
    },
  } as const;
}

export async function readAgencyEntitlements(tx: Executor, orgId: string, region: BillingRegion) {
  const organization = z.uuid().parse(orgId);
  const requestedRegion = regionSchema.parse(region);
  const { rows } = await tx.execute(sql`
    SELECT ordyn_private.agency_role(${organization}::uuid) AS role
  `);
  const role = rows[0]?.role;
  if (typeof role !== "string") throw Error("Scope unavailable for the current session");
  // Normal scoped owner/admin access persists any effective local restriction.
  // A member reads the same clock-derived policy without mutation privileges.
  if (role === "owner" || role === "admin") {
    await tx.execute(sql`SELECT ordyn_private.agency_reconcile_lifecycle(${organization}::uuid)`);
  }
  const { rows: policies } = await tx.execute(sql`
    SELECT p.*,statement_timestamp() AS database_time
    FROM ordyn_private.agency_lifecycle_summary(${organization}::uuid) p
  `);
  if (policies.length !== 1) throw Error("Scope unavailable for the current session");
  const { rows: summaries } = await tx.execute(sql`
    SELECT * FROM ordyn_private.agency_entitlement_summary(${organization}::uuid)
  `);
  const databaseTime = new Date(stamp.parse(policies[0].database_time));
  const result = resolveEntitlementSummary(summaries.length === 1 ? summaries[0] : undefined, databaseTime, policies[0]);
  if (result.state === "unavailable" || result.state === "terminated") return result;
  const catalog = await readPublishedCatalog(tx, requestedRegion);
  // A historical term retains its frozen limits even if its version is retired.
  // The regional quote is only a published catalog price for that exact version.
  const catalogPrice = catalog.find(plan => plan.planVersionId === result.planVersionId) ?? null;
  return { ...result, catalogPrice };
}

export type AgencyEntitlements = Awaited<ReturnType<typeof readAgencyEntitlements>>;
