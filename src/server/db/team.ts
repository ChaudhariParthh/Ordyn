import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { invitationCommandSchema, invitationRowSchema, memberRowSchema, memberCommandSchema, memberResultSchema, type MemberCommand, type InvitationCommand, type TeamData } from "./team-contract";

type Executor = { execute(query: SQL): PromiseLike<{rows:readonly Record<string,unknown>[]}> };
export async function readTeam(tx: Executor, org: string): Promise<TeamData> {
  const role = await tx.execute(sql`select ordyn_private.agency_role(${org}::uuid) as role`);
  const actorRole=z.enum(["owner","admin"]).parse(role.rows[0]?.role);
  const members=z.array(memberRowSchema).parse((await tx.execute(sql`select * from ordyn_private.agency_member_rows(${org}::uuid)`)).rows);
  const invitations = z.array(invitationRowSchema).parse((await tx.execute(sql`
    select id,email,agency_role as role,
      case when status='pending' and expires_at<=statement_timestamp() then 'expired' else status end as status,
      to_jsonb(expires_at)#>>'{}' as "expiresAt"
    from invitations where org_id=${org}::uuid and kind='agency'
    order by (status='pending' and expires_at>statement_timestamp()) desc,created_at desc,id desc limit 51
  `)).rows);
  return {actorRole,members:members.slice(0,50), invitations:invitations.slice(0,50),moreMembers:members.length>50,moreInvitations:invitations.length>50};
}

export async function commandInvitation(tx: Executor,input: InvitationCommand,digest: Buffer | null) {
  const command=invitationCommandSchema.parse(input);
  const {rows}=await tx.execute(sql`select ordyn_private.agency_invitation_command(
    ${command.orgId}::uuid,${command.op},${command.op==="invite"?null:command.invitationId}::uuid,
    ${command.op==="invite"?command.email:null},${command.op==="invite"?command.role:null},
    ${digest},${command.intent}::uuid) as result`);
  return invitationRowSchema.extend({deliver:z.boolean()}).parse(rows[0]?.result);
}

export async function commandMember(tx:Executor,input:MemberCommand) {
  const command=memberCommandSchema.parse(input);
  const {rows}=await tx.execute(sql`select ordyn_private.agency_member_command(
    ${command.orgId}::uuid,${command.membershipId}::uuid,${command.op},
    ${command.op==="change_role"?command.role:null},${command.op==="revoke"?command.reason:null},
    ${command.guard},${command.intent}::uuid) as result`);
  return memberResultSchema.parse(rows[0]?.result);
}
