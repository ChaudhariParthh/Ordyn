"use server";

import { randomUUID } from "node:crypto";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { identity, limit, roleUrl } from "./auth";
import { withLocalTransaction } from "./db/local";
import { organizationUpdateSchema, type OrganizationActionResult } from "./db/organization-contract";
import { updateOrganizationSettings } from "./db/organization-settings";

export async function saveOrganization(input: unknown): Promise<OrganizationActionResult> {
  const parsed = organizationUpdateSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: "Check the organization name, slug, timezone and currency." };
  try {
    const user = await identity(new Headers(await headers()));
    if (!user?.consent || !user.challenged)
      return { ok: false, message: "Sign in and complete your security verification." };
    if (!(await limit("secure:" + user.actorId, 60, 10)))
      return { ok: false, message: "Too many requests. Please wait before trying again." };
    const settings = await withLocalTransaction(roleUrl("business"), {
      actorId: user.actorId, sessionId: user.sessionId, portal: "agency", orgId: parsed.data.orgId,
    }, tx => updateOrganizationSettings(tx, parsed.data));
    revalidatePath("/agency/settings/organization");
    revalidatePath("/agency/dashboard");
    return { ok: true, settings, intent: randomUUID() };
  } catch (error) {
    const cause = error instanceof Error ? error.cause ?? error : error;
    const code = typeof cause === "object" && cause !== null && "code" in cause ? cause.code : null;
    const message = cause instanceof Error ? cause.message : "";
    if (code === "23505") return { ok: false, message: "This workspace slug is unavailable. Choose another." };
    if (message === "STALE_STATE") return { ok: false, message: "Settings changed since you opened this page. Refresh before saving again." };
    if (message === "SUBSCRIPTION_RESTRICTED") return { ok: false, message: "Organization changes are unavailable while your subscription is restricted." };
    if (message === "IDEMPOTENCY_CONFLICT") return { ok: false, message: "An earlier request used this save attempt. Refresh before retrying." };
    if (code === "42501" || message === "Scope unavailable for the current session") return { ok: false, message: "You are not authorized to manage this organization." };
    return { ok: false, message: "Settings could not be saved. Retry the same request or refresh to check the current state." };
  }
}
