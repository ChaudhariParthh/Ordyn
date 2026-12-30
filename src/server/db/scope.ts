import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";

const contextSchema = z.object({
  actorId: z.string().min(1).max(256),
  sessionId: z.string().min(1).max(256),
  orgId: z.uuid(),
  projectId: z.uuid().optional(),
  portal: z.enum(["agency", "client"]),
});

// The caller supplies the verified server identity. Database policies also
// recheck session, MFA, current membership and project assignments.
export type ScopedIdentity = z.infer<typeof contextSchema>;
type ScopeExecutor = { execute(statement: SQL): PromiseLike<{ rows: readonly Record<string, unknown>[] }> };

export async function bindScope(transaction: ScopeExecutor, identity: ScopedIdentity) {
  const scope = contextSchema.parse(identity);
  const expectedRole = scope.portal === "agency" ? "business_runtime" : "client_runtime";
  const otherRole = scope.portal === "agency" ? "client_runtime" : "business_runtime";
  const role = await transaction.execute(sql`SELECT
    pg_has_role(current_user,${expectedRole},'member')
    AND NOT pg_has_role(current_user,${otherRole},'member')
    AND NOT pg_has_role(current_user,'migration_owner','member')
    AND NOT pg_has_role(current_user,'retention_backup','member')
    AND NOT rolsuper AND NOT rolbypassrls AND NOT rolcreaterole AND NOT rolcreatedb AS allowed
    FROM pg_roles WHERE rolname=current_user`);
  if (role.rows[0]?.allowed !== true) throw new Error("Unsafe database role for scoped operation");
  await transaction.execute(sql`SELECT
    set_config('ordyn.actor_id', ${scope.actorId}, true),
    set_config('ordyn.session_id', ${scope.sessionId}, true),
    set_config('ordyn.org_id', ${scope.orgId}, true),
    set_config('ordyn.project_id', ${scope.projectId ?? ""}, true),
    set_config('ordyn.portal', ${scope.portal}, true)`);
  const permission = scope.portal === "agency"
    ? scope.projectId
      ? sql`SELECT ordyn_private.agency_project(${scope.orgId}::uuid,${scope.projectId}::uuid) AS allowed`
      : sql`SELECT ordyn_private.agency_role(${scope.orgId}::uuid) IS NOT NULL AS allowed`
    : scope.projectId
      ? sql`SELECT ordyn_private.client_project(${scope.orgId}::uuid,${scope.projectId}::uuid) AS allowed`
      : sql`SELECT EXISTS(SELECT 1 FROM client_projects WHERE org_id=${scope.orgId}::uuid) AS allowed`;
  const result = await transaction.execute(permission);
  if (result.rows[0]?.allowed !== true) throw new Error("Scope unavailable for the current session");
}
