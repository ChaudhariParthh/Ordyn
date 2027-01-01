import { z } from "zod";

export const invitationRole = z.enum(["admin","manager","contributor","finance"]);
const base = { orgId: z.uuid(), intent: z.uuid() };
export const invitationCommandSchema = z.discriminatedUnion("op", [
  z.strictObject({...base,op:z.literal("invite"),email:z.string().trim().toLowerCase().max(254).pipe(z.email()),role:invitationRole}),
  z.strictObject({...base,op:z.literal("resend"),invitationId:z.uuid()}),
  z.strictObject({...base,op:z.literal("revoke"),invitationId:z.uuid()}),
]);
export type InvitationCommand = z.infer<typeof invitationCommandSchema>;
export const invitationRowSchema = z.object({
  id:z.uuid(), email:z.string(), role:z.enum(["owner","admin","manager","contributor","finance"]),
  status:z.enum(["pending","accepted","revoked","expired"]), expiresAt:z.string(),
});
export type InvitationRow = z.infer<typeof invitationRowSchema>;
export const memberRowSchema = z.object({
  id:z.uuid(),name:z.string(),email:z.string(),
  role:z.enum(["owner","admin","manager","contributor","finance"]),
  status:z.enum(["enabled","revoked"]),guard:z.string().regex(/^[a-f0-9]{64}$/),is_self:z.boolean(),
});
export type MemberRow = z.infer<typeof memberRowSchema>;
const memberBase = {...base,membershipId:z.uuid(),guard:z.string().regex(/^[a-f0-9]{64}$/)};
export const memberCommandSchema = z.discriminatedUnion("op",[
  z.strictObject({...memberBase,op:z.literal("change_role"),role:invitationRole}),
  z.strictObject({...memberBase,op:z.literal("revoke"),reason:z.string().trim().min(1).max(500)}),
]);
export type MemberCommand=z.infer<typeof memberCommandSchema>;
export const memberResultSchema=memberRowSchema.pick({id:true,role:true,status:true,guard:true}).extend({sessionRevoked:z.boolean()});
export type TeamData = {
  actorRole:"owner"|"admin";
  members: MemberRow[];
  invitations: InvitationRow[];
  moreMembers:boolean;
  moreInvitations:boolean;
};
