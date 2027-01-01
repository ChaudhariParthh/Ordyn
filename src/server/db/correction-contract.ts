import {z} from "zod";
const base=z.object({orgId:z.uuid(),projectId:z.uuid(),intent:z.uuid()});
const detail=z.string().trim().min(1).refine(v=>new TextEncoder().encode(v).length<=8192);
const digest=z.string().regex(/^[a-f0-9]{64}$/);
export const correctionCommandSchema=z.discriminatedUnion("op",[
 base.extend({op:z.literal("create"),deliverableId:z.uuid(),scopeVersionId:z.uuid(),priorObligationId:z.uuid(),explanation:detail,correctionTerms:detail}).strict(),
 base.extend({op:z.literal("save"),correctionId:z.uuid(),explanation:detail,correctionTerms:detail,guard:digest}).strict(),
 base.extend({op:z.literal("publish"),correctionId:z.uuid(),expectedDraftDigest:digest}).strict(),
 base.extend({op:z.literal("withdraw"),correctionId:z.uuid(),reviewId:z.uuid(),termsHash:digest,reason:z.string().trim().min(1).max(500)}).strict(),
]);
export const correctionDecisionSchema=base.extend({targetKind:z.literal("correction"),reviewId:z.uuid(),targetId:z.uuid(),termsHash:digest,decision:z.enum(["approve","reject","request_changes"]),reason:z.string().trim().max(8192).optional(),acknowledged:z.boolean().optional(),acknowledgementText:z.string().max(1000).optional()}).strict().refine(p=>p.decision==="approve"?p.acknowledged===true&&!!p.acknowledgementText:!!p.reason);
export type CorrectionCommand=z.infer<typeof correctionCommandSchema>;
export type CorrectionDecision=z.infer<typeof correctionDecisionSchema>;
const bool=z.boolean().nullable().transform(v=>v===true);
export const correctionSchema=z.object({document:z.object({canonicalVersion:z.number().int(),id:z.uuid(),deliverableId:z.uuid(),scopeVersionId:z.uuid(),priorObligationId:z.uuid(),explanation:detail,correctionTerms:detail,acceptanceCriteria:z.string()}),state:z.enum(["draft","pending","approved","rejected","withdrawn","superseded"]),publishedAt:z.string().nullable(),hash:digest.nullable(),guard:digest.nullable(),reviewId:z.uuid().nullable(),canEdit:bool,canPublish:bool,canWithdraw:bool,canDecide:bool,acknowledgementText:z.string().nullable(),receipt:z.object({id:z.uuid(),actorName:z.string(),decidedAt:z.string(),outcome:z.string(),reason:z.string().nullable(),acknowledgementText:z.string().nullable(),targetHash:digest}).nullable()});
export type Correction=z.infer<typeof correctionSchema>;
