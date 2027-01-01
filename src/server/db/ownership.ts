import {sql,type SQL} from "drizzle-orm";
import {z} from "zod";
import {transferCommandSchema, transferOfferSchema,transferResultSchema,type TransferCommand} from "./ownership-contract";

type Executor={execute(query:SQL):PromiseLike<{rows:readonly Record<string,unknown>[]}>};
export async function readOwnershipOffers(tx:Executor,org:string) {
  return z.array(transferOfferSchema).parse((await tx.execute(sql`
    select id,from_name as "fromName",to_name as "toName",status,to_jsonb(expires_at)#>>'{}' as "expiresAt",is_recipient as "isRecipient"
    from ordyn_private.ownership_offers(${org}::uuid)
  `)).rows);
}
export async function commandOwnership(tx:Executor,input:TransferCommand) {
  const command=transferCommandSchema.parse(input);
  const target=command.op==="initiate"?command.toMembershipId:command.transferId;
  const {rows}=await tx.execute(sql`select ordyn_private.ownership_transfer_command(
    ${command.orgId}::uuid,${command.op},${target}::uuid,${command.intent}::uuid) as result`);
  return transferResultSchema.parse(rows[0]?.result);
}
export async function ownershipRecipient(tx:Executor,org:string,transferId:string) {
  const {rows}=await tx.execute(sql`select ordyn_private.ownership_delivery_recipient(${org}::uuid,${transferId}::uuid) as recipient`);
  return z.string().nullable().parse(rows[0]?.recipient);
}
