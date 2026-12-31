import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { PlanUsage, PlanUsageStatus } from "../../src/components/plan-usage";

it("renders accessible loading and recoverable errors without invented data", () => {
  const loading = renderToStaticMarkup(createElement(PlanUsageStatus, { state: "loading" }));
  const error = renderToStaticMarkup(createElement(PlanUsageStatus, { state: "error", retryHref: "/agency/settings/billing?org=test" }));
  expect(loading).toContain('role="status"');
  expect(loading).toContain("Loading plan and usage");
  expect(error).toContain('role="alert"');
  expect(error).toContain("Try again");
  expect(error).toContain("/agency/settings/billing?org=test");
  expect(error).not.toContain("Resource usage");
});

it("keeps missing subscription data distinct from zero usage and member billing controls", () => {
  const html = renderToStaticMarkup(createElement(PlanUsage, { owner: false, entitlement: { state: "unavailable" } }));
  expect(html).toContain("Plan unavailable");
  expect(html).toContain("Restricted access");
  expect(html).not.toContain("<progress");
  expect(html).not.toContain("Compare plans");
  expect(html).toContain("Contact your organization owner");
});
