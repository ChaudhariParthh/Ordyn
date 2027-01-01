import { sql, type SQL } from "drizzle-orm";
import { organizationSettingsSchema, organizationUpdateSchema, type OrganizationUpdate } from "./organization-contract";

type Executor = { execute(query: SQL): PromiseLike<{ rows: readonly Record<string, unknown>[] }> };
export async function readOrganizationSettings(tx: Executor, orgId: string) {
  const { rows } = await tx.execute(sql`select ordyn_private.organization_settings(${orgId}::uuid) as settings`);
  return organizationSettingsSchema.parse(rows[0]?.settings);
}

export async function updateOrganizationSettings(tx: Executor, input: OrganizationUpdate) {
  const value = organizationUpdateSchema.parse(input);
  const { rows } = await tx.execute(sql`select ordyn_private.organization_update(
    ${value.orgId}::uuid,${value.name},${value.slug},${value.timezone},${value.defaultCurrency},${value.guard},${value.intent}::uuid
  ) as settings`);
  return organizationSettingsSchema.parse(rows[0]?.settings);
}
