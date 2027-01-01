import {sql,type SQL} from "drizzle-orm";
import {z} from "zod";
import {submissionCommandSchema,submissionDecisionSchema,submissionVersionSchema,type SubmissionCommand,type SubmissionDecision} from "./submission-contract";
type Executor={execute(query:SQL):PromiseLike<{rows:readonly Record<string,unknown>[]}>};
export async function submissionCommand(tx:Executor,raw:SubmissionCommand){
 const {orgId,projectId,intent,op,...input}=submissionCommandSchema.parse(raw);
 const response=await tx.execute(sql`select ordyn_private.submission_command(${orgId}::uuid,${projectId}::uuid,${op},${JSON.stringify(input)}::jsonb,${intent}::uuid) as id`);
 return z.uuid().parse(response.rows[0]?.id);
}
export async function decideSubmission(tx:Executor,raw:SubmissionDecision){
 const {orgId,projectId,intent,...input}=submissionDecisionSchema.parse(raw);
 const response=await tx.execute(sql`select ordyn_private.decide_submission(${orgId}::uuid,${projectId}::uuid,${JSON.stringify(input)}::jsonb,${intent}::uuid) as id`);
 return z.uuid().parse(response.rows[0]?.id);
}
export async function readSubmission(tx:Executor,orgId:string,projectId:string,submissionId:string){
 return submissionVersionSchema.parse((await tx.execute(sql`select ordyn_private.read_submission(${orgId}::uuid,${projectId}::uuid,${submissionId}::uuid) as result`)).rows[0]?.result);
}
