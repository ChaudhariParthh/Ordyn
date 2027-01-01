import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import {readCursor,signCursor} from "./cursor";
import { invitationCommandSchema, invitationRowSchema, memberRowSchema, memberCommandSchema, memberResultSchema, teamQuerySchema, type MemberCommand, type InvitationCommand, type TeamData } from "./team-contract";

type Executor = { execute(query: SQL): PromiseLike<{rows:readonly Record<string,unknown>[]}> };
export async function readTeam(tx: Executor, org: string, rawQuery:unknown={ }): Promise<TeamData> {
  const query=teamQuerySchema.parse(rawQuery);
  const role=await tx.execute(sql`select ordyn_private.agency_role(${org}::uuid) as role,ordyn_private.context_actor() as actor`);
  const actorRole=z.enum(["owner","admin"]).parse(role.rows[0]?.role);
  const actor=z.string().parse(role.rows[0]?.actor);
  const memberScope=[actor,org,"members",query.memberSearch,query.memberRole,query.memberStatus];
  const inviteScope=[actor,org,"invites",query.inviteSearch,query.inviteStatus];
  const m=readCursor(memberScope,query.memberAfter),i=readCursor(inviteScope,query.inviteAfter);
  const memberRows=z.array(memberRowSchema.extend({sort_name:z.string()})).parse((await tx.execute(sql`
    select * from ordyn_private.agency_member_page(${org}::uuid,${query.memberSearch||null},${query.memberRole||null},
    ${query.memberStatus||null},${m?.[0]??null},${m?.[1]??null}::uuid)
  `)).rows);
  const inviteRows=z.array(invitationRowSchema.extend({sort_date:z.string()})).parse((await tx.execute(sql`
    select id,email,agency_role as role,
      case when status='pending' and expires_at<=statement_timestamp() then 'expired' else status end as status,
      to_jsonb(expires_at)#>>'{}' as "expiresAt",to_jsonb(created_at)#>>'{}' as sort_date
    from invitations where org_id=${org}::uuid and kind='agency'
      and (${query.inviteSearch||null}::text is null or position(lower(${query.inviteSearch}) in lower(email))>0)
      and (${query.inviteStatus||null}::text is null or (case when status='pending' and expires_at<=statement_timestamp() then 'expired' else status end)=${query.inviteStatus})
      and (${i?.[1]??null}::uuid is null or (created_at,id)<(${i?.[0]??null}::timestamptz,${i?.[1]??null}::uuid))
    order by created_at desc,id desc limit 51
  `)).rows);
  const {rows}=await tx.execute(sql`select count(*)::int as count from memberships where org_id=${org}::uuid and role='owner' and status='enabled'`);
  const ownerCount=z.number().parse(rows[0]?.count);
  const eligibleRecipients=actorRole==="owner"?z.array(memberRowSchema).parse((await tx.execute(sql`select * from ordyn_private.agency_member_rows(${org}::uuid)`)).rows).filter(row=>row.status==="enabled"&&row.role!=="owner"):[];
  const members=memberRows.slice(0,50),invitations=inviteRows.slice(0,50);
  return {actorRole,ownerCount,eligibleRecipients,query,members:members.map(row=>memberRowSchema.parse(row)),invitations:invitations.map(row=>invitationRowSchema.parse(row)),
    moreMembers:memberRows.length>50,moreInvitations:inviteRows.length>50,
    nextMembers:memberRows.length>50?signCursor(memberScope,[members[49].sort_name,members[49].id]):undefined,
    nextInvitations:inviteRows.length>50?signCursor(inviteScope,[invitations[49].sort_date,invitations[49].id]):undefined};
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
  if(command.op==="restore") {
    const {rows}=await tx.execute(sql`select ordyn_private.agency_member_restore(${command.orgId}::uuid,${command.membershipId}::uuid,${command.reason},${command.guard},${command.intent}::uuid) as result`);
    return memberResultSchema.parse(rows[0]?.result);
  }
  const {rows}=await tx.execute(sql`select ordyn_private.agency_member_command(
    ${command.orgId}::uuid,${command.membershipId}::uuid,${command.op},
    ${command.op==="change_role"?command.role:null},${command.op==="revoke"?command.reason:null},
    ${command.guard},${command.intent}::uuid) as result`);
  return memberResultSchema.parse(rows[0]?.result);
}
