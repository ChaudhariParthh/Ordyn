import { z } from "zod";
const base={orgId:z.uuid(),intent:z.uuid()};
export const transferCommandSchema=z.discriminatedUnion("op",[
  z.strictObject({...base,op:z.literal("initiate"),toMembershipId:z.uuid()}),
  z.strictObject({...base,op:z.literal("accept"),transferId:z.uuid()}),
  z.strictObject({...base,op:z.literal("cancel"),transferId:z.uuid()}),
]);
export type TransferCommand=z.infer<typeof transferCommandSchema>;
export const transferState=z.enum(["pending","accepted","revoked","expired"]);
export const transferOfferSchema=z.object({
  id:z.uuid(),fromName:z.string(),toName:z.string(),status:transferState,expiresAt:z.string(),isRecipient:z.boolean(),
});
export type TransferOffer=z.infer<typeof transferOfferSchema>;
export const transferResultSchema=z.object({
  transferId:z.uuid(),state:transferState,expiresAt:z.string(),sessionRevoked:z.boolean(),notify:z.boolean(),
});
