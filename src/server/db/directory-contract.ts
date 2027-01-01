import {z} from "zod";
const optionalText=(max:number)=>z.string().trim().max(max).optional();
export const clientInput=z.object({name:z.string().trim().min(1).max(200),businessEmail:z.email().max(254).optional(),address:optionalText(1000),externalReference:optionalText(200)}).strict();
const projectInput=z.object({clientId:z.uuid().optional(),newClient:clientInput.optional(),title:z.string().trim().min(1).max(200),description:optionalText(5000),currency:z.string().regex(/^[A-Z]{3}$/),plannedStart:z.iso.date().optional(),plannedEnd:z.iso.date().optional(),managerMembershipId:z.uuid().optional()}).strict().refine(v=>!!v.clientId!==!!v.newClient,"Choose one client").refine(v=>!v.plannedStart||!v.plannedEnd||v.plannedStart<=v.plannedEnd,"End date must follow start date");
const base=z.object({orgId:z.uuid(),intent:z.uuid()});
export const directoryCreateSchema=z.discriminatedUnion("op",[base.extend({op:z.literal("clients.create"),input:clientInput}),base.extend({op:z.literal("projects.create"),input:projectInput})]);
export type DirectoryCreate=z.infer<typeof directoryCreateSchema>;
export const directoryQuerySchema=z.object({search:z.string().trim().max(200).optional(),status:z.enum(["active","archived","draft","awaiting_scope","on_hold","completed"]).or(z.literal("")).optional().transform(v=>v||undefined),after:z.string().max(2048).optional(),clientId:z.uuid().or(z.literal("")).optional().transform(v=>v||undefined),assigneeId:z.uuid().or(z.literal("")).optional().transform(v=>v||undefined)});
export type DirectoryQuery=z.infer<typeof directoryQuerySchema>;
export type DirectoryData={kind:"clients"|"projects";query:DirectoryQuery;rows:{id:string;name:string;status:string;client?:string;currency?:string}[];next?:string;clients:{id:string;name:string}[];currencies:string[];managers:{id:string;name:string}[];canCreate:boolean;canChooseManager:boolean};

const editBase=base.extend({id:z.uuid(),guard:z.string().regex(/^[a-f0-9]{64}$/)});
const reason=z.object({reason:z.string().trim().min(1).max(500)}).strict();
export const directoryUpdateSchema=z.discriminatedUnion("op",[
 editBase.extend({op:z.literal("clients.update"),input:clientInput.partial().extend({businessEmail:z.email().max(254).nullish(),address:z.string().trim().max(1000).nullish(),externalReference:z.string().trim().max(200).nullish()}).strict()}),
 editBase.extend({op:z.literal("clients.archive"),input:reason}),editBase.extend({op:z.literal("clients.restore"),input:reason}),
 editBase.extend({op:z.literal("projects.updateMetadata"),input:z.object({title:z.string().trim().min(1).max(200).optional(),description:z.string().trim().max(5000).nullish(),currency:z.string().regex(/^[A-Z]{3}$/).optional(),plannedStart:z.iso.date().nullish(),plannedEnd:z.iso.date().nullish(),managerMembershipId:z.uuid().optional()}).strict()}),
 editBase.extend({op:z.literal("projects.pause"),input:reason}),editBase.extend({op:z.literal("projects.resume"),input:reason}),
]);
export type DirectoryUpdate=z.infer<typeof directoryUpdateSchema>;
export type DirectoryDetail={id:string;kind:DirectoryData["kind"];name:string;status:string;guard:string;canEdit:boolean;businessEmail?:string|null;address?:string|null;externalReference?:string|null;clientId?:string;client?:string;description?:string|null;currency?:string;currencyLocked?:boolean;plannedStart?:string|null;plannedEnd?:string|null;managerId?:string;managers:{id:string;name:string}[];currencies:string[]};

export const participantCommandSchema=z.discriminatedUnion("op",[
 base.extend({op:z.literal("assignment"),projectId:z.uuid(),membershipId:z.uuid(),assign:z.boolean(),reason:z.string().trim().max(500).optional()}),
 base.extend({op:z.literal("authority"),projectId:z.uuid(),designation:z.enum(["scope_commercial","deliverable"]),accessId:z.uuid().nullable(),expectedGrantId:z.uuid().nullable(),reason:z.string().trim().min(1).max(500),expiresAt:z.iso.datetime({offset:true}).nullish()}),
 base.extend({op:z.literal("contact.add"),clientId:z.uuid(),name:z.string().trim().min(1).max(200),email:z.email().max(254).transform(v=>v.toLowerCase())}),
 base.extend({op:z.literal("contact.update"),clientId:z.uuid(),contactId:z.uuid(),guard:z.string().regex(/^[a-f0-9]{64}$/),name:z.string().trim().min(1).max(200),email:z.email().max(254).transform(v=>v.toLowerCase())}),
 base.extend({op:z.literal("contact.revoke"),clientId:z.uuid(),contactId:z.uuid(),reason:z.string().trim().min(1).max(500)}),
]);
export type ParticipantCommand=z.infer<typeof participantCommandSchema>;
export const clientAccessCommandSchema=z.discriminatedUnion("op",[
 base.extend({op:z.literal("invite"),projectId:z.uuid(),targetId:z.uuid(),role:z.enum(["approver","reviewer"])}),
 base.extend({op:z.literal("resend"),projectId:z.uuid(),targetId:z.uuid()}),
 base.extend({op:z.literal("revoke_invite"),projectId:z.uuid(),targetId:z.uuid()}),
 base.extend({op:z.literal("role"),projectId:z.uuid(),targetId:z.uuid(),role:z.enum(["approver","reviewer"]),guard:z.string().regex(/^[a-f0-9]{64}$/),reason:z.string().trim().min(1).max(500)}),
 base.extend({op:z.literal("revoke_access"),projectId:z.uuid(),targetId:z.uuid(),reason:z.string().trim().min(1).max(500)}),
]);
export type ClientAccessCommand=z.infer<typeof clientAccessCommandSchema>;
export const participantPageSchema=z.object({contactAfter:z.string().max(2048).optional(),accessAfter:z.string().max(2048).optional(),inviteAfter:z.string().max(2048).optional(),grantAfter:z.string().max(2048).optional(),contactSearch:z.string().trim().max(200).optional(),accessState:z.enum(["accepted","pending","revoked"]).or(z.literal("")).optional().transform(v=>v||undefined)});
export type ParticipantPage=z.infer<typeof participantPageSchema>;
export type ParticipantData={page?:ParticipantPage;nextContact?:string;nextAccess?:string;nextInvitation?:string;nextGrant?:string;members:{id:string;name:string;role:string;assigned:boolean;accountable:boolean}[];contacts:{id:string;name:string;email:string;status:string;guard:string;linked:boolean}[];access:{id:string;name:string;role:string;accepted:boolean;revoked:boolean;guard:string}[];invitations:{id:string;name:string;status:string;expiresAt:string}[];grants:{id:string;accessId:string;designation:string;name:string;expiry:string|null;effectiveAt:string;revokedAt:string|null;reason:string|null;current:boolean}[]};
