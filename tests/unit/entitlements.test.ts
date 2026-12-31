import { describe, expect, it } from "vitest";
import { resolveEntitlementSummary } from "../../src/server/db/entitlements";

const trial = {
  plan_code: "growth",
  plan_version_id: "00000000-0000-4000-8000-000000000001",
  status: "trialing",
  mode: "trial",
  period_start: "2026-01-01T00:00:00.000Z",
  period_end: "2026-01-15T00:00:00.000Z",
  active_seat_limit: 10,
  active_project_limit: 50,
  storage_bytes_limit: "50000000000",
  monthly_ai_limit: 250,
  usage: [{ metric: "agency_seats", committed: "3", reserved: "1", periodStart: null, periodEnd: null }],
};
const withinTrial = new Date("2026-01-02T00:00:00.000Z");
const activePolicy = {
  state: "trialing", new_work: true, grace_until: null, restriction_started_at: null,
  decision_until: null, export_until: null, can_read: true, can_export: true, can_manage_billing: true,
};
const expiredPolicy = {
  ...activePolicy, state: "expired", new_work: false,
  restriction_started_at: trial.period_end, decision_until: "2026-02-14T00:00:00.000Z",
};

describe("entitlement resolution", () => {
  it("uses frozen limits and distinguishes eligible new work from disabled AI", () => {
    const result = resolveEntitlementSummary(trial, withinTrial, activePolicy);
    expect(result).toMatchObject({
      state: "trialing",
      limits: { agencySeats: 10, activeProjects: 50, storageBytes: "50000000000", monthlyAi: 250 },
      clientCollaboratorsIncluded: true,
      features: { newWorkEligible: true, scopeAndApprovals: true, revenueReports: true, auditHistory: true, authorizedExports: true, aiEnabled: false },
      usage: [{ metric: "agency_seats", committed: "3", reserved: "1", remaining: "6", overLimit: false }],
    });
  });
  it("blocks new work at the expiry boundary while retaining historical entitlement information", () => {
    expect(resolveEntitlementSummary({
      ...trial, period_start: "2026-01-01 00:00:00+00",
      period_end: "2026-01-15 00:00:00+00",
    }, withinTrial, activePolicy)).toMatchObject({ state: "trialing" });
    expect(resolveEntitlementSummary(trial, new Date(trial.period_end), expiredPolicy)).toMatchObject({
      state: "expired", features: { newWorkEligible: false, authorizedExports: true, auditHistory: true },
      limits: { activeProjects: 50 },
    });
    expect(resolveEntitlementSummary({ ...trial, status: "restricted" }, withinTrial, {
      ...expiredPolicy, state: "restricted",
    })).toMatchObject({
      state: "restricted", features: { newWorkEligible: false },
    });
  });
  it("fails closed for missing, unsupported, inconsistent or malformed terms", () => {
    for (const row of [
      undefined, { ...trial, plan_code: "unknown" }, { ...trial, plan_code: "starter" },
      { ...trial, status: "active" }, { ...trial, storage_bytes_limit: "-1" },
      { ...trial, period_start: null }, { ...trial, period_end: trial.period_start },
      { ...trial, usage: [...trial.usage, ...trial.usage] },
    ]) {
      expect(resolveEntitlementSummary(row, withinTrial, activePolicy)).toMatchObject({ state: "unavailable" });
    }
  });
  it("preserves paid term limits, exact byte arithmetic and missing counter information", () => {
    const result = resolveEntitlementSummary({
      ...trial, status: "active", mode: "paid",
      storage_bytes_limit: "9007199254740993",
      usage: [{ metric: "storage_bytes", committed: "9007199254740992", reserved: "2", periodStart: null, periodEnd: null }],
    }, withinTrial, { ...activePolicy, state: "active" });
    expect(result).toMatchObject({
      state: "active", features: { newWorkEligible: true },
      usage: [{ metric: "storage_bytes", remaining: "0", overLimit: true }],
    });
  });
  it("uses the database policy for grace and termination access, with billing owner-only", () => {
    expect(resolveEntitlementSummary({ ...trial, status: "past_due", mode: "paid" }, withinTrial, {
      ...activePolicy, state: "grace", grace_until: "2026-01-08T00:00:00.000Z",
      can_export: false, can_manage_billing: false,
    })).toMatchObject({state:"grace",features:{newWorkEligible:true,authorizedExports:false},access:{canManageBilling:false}});
    expect(resolveEntitlementSummary(undefined, withinTrial, {
      ...expiredPolicy, state:"terminated", export_until:"2026-02-01T00:00:00.000Z",can_manage_billing:false,
    })).toMatchObject({state:"terminated",access:{canRead:true,canExport:true,canManageBilling:false}});
    expect(resolveEntitlementSummary(trial, withinTrial, {...expiredPolicy,new_work:true})).toEqual({state:"unavailable"});
  });
});
