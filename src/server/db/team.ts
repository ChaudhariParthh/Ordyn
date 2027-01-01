import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { invitationCommandSchema, invitationRowSchema, type InvitationCommand, type TeamData } from "./team-contract";

type Executor = { execute(query: SQL): PromiseLike<{rows:readonly Record<string,unknown>[]}> };
export async function readTeam(tx: Executor, org: string): Promise<TeamData> {
  const role = await tx.execute(sql`select ordyn_private.agency_role(${org}::uuid) as role`);
  if (!["owner","admin"].includes(String(role.rows[0]?.role))) throw Error("FORBIDDEN");
  const members = z.array(z.object({id:z.uuid(),name:z.string(),email:z.string(),role:z.string(),status:z.string()})).parse(
    (await tx.execute(sql`select * from ordyn_private.agency_team_members(${org}::uuid)`)).rows);
  const invitations = z.array(invitationRowSchema).parse((await tx.execute(sql`
    select id,email,agency_role as role,
      case when status='pending' and expires_at<=statement_timestamp() then 'expired' else status end as status,
      to_jsonb(expires_at)#>>'{}' as "expiresAt"
    from invitations where org_id=${org}::uuid and kind='agency'
    order by (status='pending' and expires_at>statement_timestamp()) desc,created_at desc,id desc limit 51
  `)).rows);
  return {members:members.slice(0,50), invitations:invitations.slice(0,50),moreMembers:members.length>50,moreInvitations:invitations.length>50};
}

export async function commandInvitation(tx: Executor,input: InvitationCommand,digest: Buffer | null) {
  const command=invitationCommandSchema.parse(input);
  const {rows}=await tx.execute(sql`select ordyn_private.agency_invitation_command(
    ${command.orgId}::uuid,${command.op},${command.op==="invite"?null:command.invitationId}::uuid,
    ${command.op==="invite"?command.email:null},${command.op==="invite"?command.role:null},
    ${digest},${command.intent}::uuid) as result`);
  return invitationRowSchema.extend({deliver:z.boolean()}).parse(rows[0]?.result);
}
