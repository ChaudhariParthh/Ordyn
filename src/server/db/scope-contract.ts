import {z} from "zod";
const text=z.string().refine(v=>new TextEncoder().encode(v).length<=32768,"Text exceeds 32 KiB");
const money=z.string().regex(/^(0|[1-9][0-9]{0,19})$/);
const date=z.iso.date().nullable();
const digest=z.string().regex(/^[a-f0-9]{64}$/);
export const deliverableDraftSchema=z.object({deliverableId:z.uuid().optional(),position:z.number().int().nonnegative(),name:z.string().trim().min(1).max(200),description:text,acceptanceCriteria:text,inclusions:text,exclusions:text,dependencies:text,required:z.boolean(),included:z.boolean(),dueDate:date,revisionLimit:z.number().int().min(0).max(999999999).nullable(),revisionUnlimited:z.boolean()}).strict().refine(d=>d.revisionUnlimited===(d.revisionLimit===null),"Choose finite or unlimited revisions");
export const scopeDraftSchema=z.object({summary:text,inclusions:text,exclusions:text,dependencies:text,agreedStart:date,agreedEnd:date,totalNet:money,deliverables:z.array(deliverableDraftSchema).max(200)}).strict().refine(d=>!d.agreedStart||!d.agreedEnd||d.agreedStart<=d.agreedEnd,"End date must follow start date").refine(d=>d.deliverables.every((item,i)=>item.position===i),"Deliverable order changed").refine(d=>new TextEncoder().encode(JSON.stringify(d)).length<=262144,"Document exceeds 256 KiB");
const base=z.object({orgId:z.uuid(),projectId:z.uuid(),intent:z.uuid()});
export const scopeCommandSchema=z.discriminatedUnion("op",[
 base.extend({op:z.literal("create"),basedOnScopeId:z.uuid().optional(),scope:scopeDraftSchema}),
 base.extend({op:z.literal("save"),scopeVersionId:z.uuid(),guard:digest,scope:scopeDraftSchema}),
 base.extend({op:z.literal("publish"),scopeVersionId:z.uuid(),expectedDraftDigest:digest,supersedePendingReviewId:z.uuid().nullable()}),
 base.extend({op:z.literal("withdraw"),scopeVersionId:z.uuid(),reviewId:z.uuid(),termsHash:digest,reason:z.string().trim().min(1).max(500)}),
]);
export const decisionSchema=base.extend({reviewId:z.uuid(),targetId:z.uuid(),targetKind:z.literal("scope"),termsHash:digest,decision:z.enum(["approve","reject","request_changes"]),reason:z.string().trim().max(8192).optional(),acknowledged:z.boolean().optional(),acknowledgementText:z.string().max(1000).optional()}).strict().refine(v=>v.decision==="approve"?v.acknowledged===true&&!!v.acknowledgementText:!!v.reason,"Explicit acknowledgement or reason required");
export type ScopeDraft=z.infer<typeof scopeDraftSchema>;
export type ScopeCommand=z.infer<typeof scopeCommandSchema>;
export type ScopeDecision=z.infer<typeof decisionSchema>;
const canonicalDeliverable=deliverableDraftSchema.safeExtend({deliverableId:z.uuid(),obligationId:z.uuid()});
const documentSchema=z.object({canonicalVersion:z.number().int(),scopeId:z.uuid(),versionNo:z.number().int(),currency:z.string(),exponent:z.number().int(),summary:text,inclusions:text,exclusions:text,dependencies:text,agreedStart:date,agreedEnd:date,totalNet:money,deliverables:z.array(canonicalDeliverable)});
const status=z.enum(["draft","pending","approved","rejected","changes_requested","withdrawn","superseded"]);
const bool=z.boolean().nullable().transform(v=>v===true);
export const scopeVersionSchema=z.object({document:documentSchema,status,publishedAt:z.string().nullable(),hash:digest.nullable(),guard:digest.nullable(),currentEffective:bool,effectiveNo:z.number().int().nullable(),reviewId:z.uuid().nullable(),reviewState:z.string().nullable(),pendingReviewId:z.uuid().nullable(),canEdit:bool,canPublish:bool,canWithdraw:bool,canDecide:bool,acknowledgementText:z.string().nullable(),receipt:z.object({id:z.uuid(),actorName:z.string(),actorEmail:z.string(),decidedAt:z.string(),outcome:z.string(),reason:z.string().nullable(),acknowledgementText:z.string().nullable(),targetHash:digest}).nullable()});
export type ScopeVersion=z.infer<typeof scopeVersionSchema>;
export const scopeRefSchema=z.object({id:z.uuid(),versionNo:z.number().int(),status,publishedAt:z.string().nullable(),effectiveNo:z.number().int().nullable()});
export type ScopeRef=z.infer<typeof scopeRefSchema>;
export type ScopeOverview={projectName:string;projectCurrency:string;projectExponent:number;canCreate:boolean;effective:ScopeVersion|null;pending:ScopeVersion|null;selected:ScopeVersion|null;history:ScopeRef[];next?:string;compare?:{left:ScopeVersion;right:ScopeVersion;changes:{label:string;before:string;after:string}[]}};
