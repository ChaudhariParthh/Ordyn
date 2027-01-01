import {sql,type SQL} from "drizzle-orm";
import {z} from "zod";
import {correctionCommandSchema,correctionDecisionSchema,correctionSchema,type CorrectionCommand,type CorrectionDecision} from "./correction-contract";
type Executor={execute(query:SQL):PromiseLike<{rows:readonly Record<string,unknown>[]}>};
export async function correctionCommand(tx:Executor,raw:CorrectionCommand){
 const {orgId,projectId,intent,op,...input}=correctionCommandSchema.parse(raw);
 return z.uuid().parse((await tx.execute(sql`select ordyn_private.correction_command(${orgId}::uuid,${projectId}::uuid,${op},${JSON.stringify(input)}::jsonb,${intent}::uuid) as id`)).rows[0]?.id);
}
export async function decideCorrection(tx:Executor,raw:CorrectionDecision){
 const {orgId,projectId,intent,...input}=correctionDecisionSchema.parse(raw);
 return z.uuid().parse((await tx.execute(sql`select ordyn_private.decide_correction(${orgId}::uuid,${projectId}::uuid,${JSON.stringify(input)}::jsonb,${intent}::uuid) as id`)).rows[0]?.id);
}
export async function readCorrection(tx:Executor,orgId:string,projectId:string,correctionId:string){
 return correctionSchema.parse((await tx.execute(sql`select ordyn_private.read_correction(${orgId}::uuid,${projectId}::uuid,${correctionId}::uuid) as result`)).rows[0]?.result);
}
