import {z} from "zod";
import {externalAssetUrlSchema} from "./files";
const digest=z.string().regex(/^[a-f0-9]{64}$/);
const notes=z.string().refine(v=>new TextEncoder().encode(v).length<=32768);
const label=z.string().trim().min(1).max(200);
const assetSchema=z.union([
 z.object({label,attachmentId:z.uuid()}).strict(),
 z.object({label,externalUrl:externalAssetUrlSchema}).strict(),
]);
const base=z.object({orgId:z.uuid(),projectId:z.uuid(),intent:z.uuid()});
const contents=z.object({notes,assets:z.array(assetSchema).max(50)});
export const submissionCommandSchema=z.discriminatedUnion("op",[
 base.extend({op:z.literal("create"),deliverableId:z.uuid(),obligationId:z.uuid(),scopeVersionId:z.uuid(),basedOnSubmissionId:z.uuid().optional(),...contents.shape}).strict(),
 base.extend({op:z.literal("save"),submissionId:z.uuid(),guard:digest,...contents.shape}).strict(),
 base.extend({op:z.literal("publish"),submissionId:z.uuid(),expectedDraftDigest:digest,supersedePendingReviewId:z.uuid().nullable()}).strict(),
 base.extend({op:z.literal("withdraw"),submissionId:z.uuid(),reviewId:z.uuid(),termsHash:digest,reason:z.string().trim().min(1).max(500)}).strict(),
]);
export const submissionDecisionSchema=base.extend({targetKind:z.literal("submission"),reviewId:z.uuid(),targetId:z.uuid(),termsHash:digest,decision:z.enum(["approve","reject","request_changes"]),reason:z.string().trim().max(8192).optional(),acknowledged:z.boolean().optional(),acknowledgementText:z.string().max(1000).optional()}).strict().refine(p=>p.decision==="approve"?p.acknowledged===true&&!!p.acknowledgementText:!!p.reason);
export type SubmissionCommand=z.infer<typeof submissionCommandSchema>;
export type SubmissionDecision=z.infer<typeof submissionDecisionSchema>;
export type SubmissionAsset=z.infer<typeof assetSchema>;
const bool=z.boolean().nullable().transform(v=>v===true);
export const submissionVersionSchema=z.object({
 document:z.object({id:z.uuid(),canonicalVersion:z.number().int(),deliverableId:z.uuid(),obligationId:z.uuid(),scopeVersionId:z.uuid(),versionNo:z.number().int(),notes,criteria:z.object({name:z.string(),description:z.string(),acceptanceCriteria:z.string(),inclusions:z.string(),exclusions:z.string(),dependencies:z.string()}),assets:z.array(z.object({position:z.number().int(),label,attachmentId:z.uuid().nullable(),externalUrl:z.string().nullable(),digest:digest.nullable()}))}),
 state:z.enum(["draft","published","superseded","withdrawn","accepted","rejected","revisions_requested"]),publishedAt:z.string().nullable(),hash:digest.nullable(),guard:digest.nullable(),reviewId:z.uuid().nullable(),reviewState:z.string().nullable(),pendingReviewId:z.uuid().nullable(),canEdit:bool,canPublish:bool,canWithdraw:bool,canDecide:bool,acknowledgementText:z.string().nullable(),
 assetStates:z.array(z.object({attachmentId:z.uuid(),state:z.string(),filename:z.string()})),
 receipt:z.object({id:z.uuid(),actorName:z.string(),decidedAt:z.string(),outcome:z.string(),reason:z.string().nullable(),acknowledgementText:z.string().nullable(),targetHash:digest}).nullable()
});
export type SubmissionVersion=z.infer<typeof submissionVersionSchema>;
