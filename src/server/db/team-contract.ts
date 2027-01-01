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
export type TeamData = {
  members: { id:string; name:string; email:string; role:string; status:string }[];
  invitations: InvitationRow[];
  moreMembers:boolean;
  moreInvitations:boolean;
};
