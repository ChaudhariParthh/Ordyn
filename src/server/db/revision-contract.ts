import {z} from "zod";
const detail=z.string().refine(v=>new TextEncoder().encode(v).length<=8192);
const digest=z.string().regex(/^[a-f0-9]{64}$/);
const base=z.object({orgId:z.uuid(),projectId:z.uuid(),intent:z.uuid()});
export const feedbackCommandSchema=base.extend({reviewId:z.uuid(),parentId:z.uuid().optional(),kind:z.enum(["comment","revision_request","scope_change_request"]),body:detail.refine(v=>v.trim().length>0),visibility:z.enum(["shared","internal"])}).strict();
export const revisionItemSchema=z.object({feedbackId:z.uuid(),classification:z.enum(["included","correction","out_of_scope","needs_clarification"]),sharedReason:detail.optional(),internalReason:detail.optional()}).strict();
const items=z.array(revisionItemSchema).min(1).max(100).refine(v=>new Set(v.map(i=>i.feedbackId)).size===v.length);
export const revisionCommandSchema=z.discriminatedUnion("op",[
 base.extend({op:z.literal("create"),deliverableId:z.uuid(),submissionId:z.uuid(),items}).strict(),
 base.extend({op:z.literal("save"),roundId:z.uuid(),items,guard:digest}).strict(),
 base.extend({op:z.literal("confirm"),roundId:z.uuid(),expectedRoundRevision:digest,expectedAllowanceEpoch:z.string().regex(/^\d+$/),sharedReason:detail.optional()}).strict(),
 base.extend({op:z.literal("reverse"),roundId:z.uuid(),confirmationEventId:z.uuid(),reason:detail.refine(v=>v.trim().length>0)}).strict(),
]);
export type FeedbackCommand=z.infer<typeof feedbackCommandSchema>;
export type RevisionCommand=z.infer<typeof revisionCommandSchema>;
export type RevisionItem=z.infer<typeof revisionItemSchema>;
export const feedbackSchema=z.object({id:z.uuid(),parentId:z.uuid().nullable(),kind:z.string(),body:detail,visibility:z.enum(["shared","internal"]),authorName:z.string(),authorRole:z.string(),createdAt:z.string()});
export type Feedback=z.infer<typeof feedbackSchema>;
export const revisionSchema=z.object({id:z.uuid(),deliverableId:z.uuid(),submissionId:z.uuid(),roundNo:z.number().int(),state:z.enum(["draft","confirmed","reversed"]),confirmedAt:z.string().nullable(),sharedReason:z.string().nullable(),guard:digest.nullable(),allowanceEpoch:z.string().regex(/^\d+$/),potentialDelta:z.union([z.literal(0),z.literal(1)]),allowance:z.object({limit:z.number().int().nullable(),unlimited:z.boolean(),consumed:z.number().int(),remaining:z.number().int().nullable()}),items:z.array(revisionItemSchema),events:z.array(z.object({id:z.uuid(),kind:z.enum(["confirmation","reversal"]),delta:z.number().int(),reason:z.string().nullable(),createdAt:z.string()}))});
export type RevisionRound=z.infer<typeof revisionSchema>;
