# Ordyn — Product Requirements Document

**Every commitment counts.**

| Document field | Value |
|---|---|
| Product | Ordyn |
| Category | Agency scope management, client approvals and revenue protection |
| Status | Approved for design and architecture planning |
| Version | 1.1 |
| Approval | Founder approved D-01 through D-16 in this conversation, with refinements recorded in Section 19. |
| Intended audience | Product, design, engineering, security, operations and commercial stakeholders |
| Baseline | Product brief supplied by the founder. No existing application or repository configuration was present in the project root when inspected. |

This document defines the approved product baseline and intended launch scope of Ordyn. Requirements marked MVP are launch requirements. Future items are excluded from MVP acceptance. Approved product decisions authorize design and architecture planning. Provisional pricing, unvalidated pilot targets, legal and privacy review, external validation and architecture selections remain subject to the gates in Section 19. No customer traction or validated commercial outcomes are assumed.

## 1. Product vision and problem

### 1.1 Problem statement

Agencies frequently agree to work through proposals, email threads, meetings and messaging tools. As delivery proceeds, requested changes accumulate, approval evidence becomes fragmented, and teams struggle to establish whether a request is included in the agreed scope. Revision limits are difficult to enforce consistently. Additional work can be performed before a quote is authorized, resulting in margin erosion, delays, disputes and poor client relationships.

Clients face a related problem. They need a clear record of what was agreed, what requires their attention, what they have accepted, and how new requests affect the cost and delivery commitments.

### 1.2 Value proposition

Ordyn gives agencies and their clients a shared, versioned record of project commitments, deliverable decisions and commercial changes. Agencies can capture feedback, track included revisions, identify scope exceptions and secure approval for additional work before delivery. Clients can review the exact proposal or deliverable version and make a documented decision with visibility into the cost and timeline implications.

### 1.3 Product objectives

- Make approved project commitments accessible and traceable throughout delivery.
- Reduce ambiguity around deliverables, exclusions, acceptance criteria and revision allowances.
- Give agencies an actionable workflow for scope exceptions and additional quotations.
- Provide trustworthy revenue visibility grounded in commercial decisions and recorded financial events.
- Keep client review and approval simple enough to use without training.

### 1.4 Product boundaries

- Ordyn is the system of record for project scope, approvals, revisions and commercial changes.
- Basic project metadata, owners, milestones and agreed dates are supported where needed for scope control.
- Task boards, resource utilization, time tracking, payroll, full CRM, accounting ledgers, automated collections and general collaboration feeds are outside the MVP.
- Ordyn records explicit decisions by authorized people. It does not execute contracts, make commercial decisions or charge project clients autonomously.

## 2. Customers and personas

### 2.1 Target segments

| Segment | Typical scope risk | Relevant Ordyn workflow |
|---|---|---|
| Web development agencies | Additional pages, integrations or design rounds | Deliverable-level scope, revision tracking, change orders |
| Software development firms | New requirements, acceptance disputes and dependency changes | Versioned specifications, acceptance criteria, commercial impact |
| Digital marketing agencies | Extra channels, campaigns or creative requests | Defined deliverable allowances and additional quotations |
| Creative and branding studios | Repeated creative alterations and new asset formats | Review versions, consolidated feedback and revision limits |
| Consultancy firms | Expanded research, workshops or advisory deliverables | Agreed outputs, exclusions and client decisions |
| Video production agencies | Additional edits, shoot days or exports | Version review, revision allowances and price changes |

Initial ideal customer profile is a service firm with recurring client projects, fixed-fee or milestone-based engagements, several internal collaborators and a designated client approver. Small and mid-sized fixed-fee web, software and creative agencies in India and international markets are the approved initial focus. Specific international launch jurisdictions require validation. Larger procurement-heavy engagements, open-ended time-and-materials and recurring retainer workflows require further validation.

### 2.2 Personas and jobs to be done

| Persona | Job to be done | Primary needs |
|---|---|---|
| Agency owner / operations lead | Protect margins and standardize commitments | Organization dashboard, commercial oversight, revenue reporting, subscription control |
| Project / account manager | Move a project from agreed scope to accepted delivery | Scope drafting, review coordination, revision decisions, client communication |
| Delivery team member | Produce and submit agreed outputs | Current scope, acceptance criteria, feedback, submission history |
| Agency commercial / finance lead | Make approved work billable and reconcile receipts | Quote review, approved value, invoiced and collected amounts, exports |
| Client approver | Accept or reject commitments and outputs with confidence | Clear version, context, impact, authorization and decision receipt |
| Client reviewer | Give actionable feedback on assigned projects | Easy review, comments, revision requests and status updates |

## 3. Competitive positioning

The following is a category-level positioning hypothesis for product discovery. It is based on the intended workflow and does not assert feature gaps in specific vendors or measured market superiority.

| Alternative category | Common customer job | Ordyn's intended focus |
|---|---|---|
| General project management | Coordinate execution, tasks and deadlines | Connect scope commitments, acceptance and commercial change evidence |
| Proposal and e-signature software | Establish initial commercial agreements | Carry the approved baseline through delivery and subsequent changes |
| Proofing and review software | Gather feedback and approve creative assets | Connect feedback and revision rounds to contractual allowances and paid changes |
| Invoicing and accounting software | Bill customers and track transactions | Establish approved additional-work value and evidence for downstream billing |
| Email, chat and spreadsheets | Flexible communication and manual tracking | Provide structured decisions, shared version history and traceable financial status |

Positioning statement: For agencies delivering client-funded work, Ordyn is a scope management and approval platform that links client commitments and feedback to authorized commercial changes. The intended differentiation is the continuous record from scope acceptance to incremental approved value.

Competitive hypotheses to validate through interviews and workflow demonstrations include willingness to maintain a dedicated commitment record, client adoption of a portal, the cost of switching from email, pricing sensitivity and whether incumbent tools already satisfy the complete workflow.

## 4. Core journeys and user stories

### 4.1 Organization onboarding

1. Owner creates an account, verifies email and creates an agency organization.
2. Owner configures organization identity and timezone, selects a subscription or trial and invites team members.
3. Project manager creates a client organization record and invites its contacts to the relevant project.
4. Client accepts an invitation and sees only assigned projects and authorized actions.

**US-01** As an owner, I can establish a workspace and invite collaborators with explicit roles so that agency data and responsibilities stay controlled.

### 4.2 Establish an agreed scope

1. Project manager creates a project with a project manager, client, currency and basic delivery dates.
2. Manager drafts deliverables, inclusion and exclusion details, acceptance criteria, price, dates and revision allowances.
3. Authorized agency member publishes the scope for review. Client approver sees the exact submitted version.
4. Client approves, rejects or requests changes. Agency revises and republishes if necessary.
5. On approval, the immutable version becomes the effective baseline and all authorized participants receive confirmation.

**US-02** As a project manager, I can obtain explicit approval of a precise scope version before work is treated as agreed.

**US-03** As a client approver, I can see what is included, excluded, priced and limited before committing.

### 4.3 Submit and review deliverables

1. Agency uploads assets or supplies links against an approved deliverable, including submission notes and the relevant scope reference.
2. Client reviewers provide feedback. The authorized decision-maker approves, rejects or requests revisions.
3. Agency evaluates the feedback against the applicable scope and remaining revision allowance, records a decision and submits another version if needed.
4. All parties can see the submission history and final acceptance.

**US-04** As a delivery member, I can submit new versions and see consolidated, version-linked feedback.

**US-05** As a client reviewer, I can request a change or leave feedback on a specific submission without creating ambiguity about approval.

**US-06** As a manager, I can distinguish included revisions, corrections and additional requests so that the allowance is applied fairly.

### 4.4 Commercial change

1. Agency or client raises a change request; a request may originate from deliverable feedback.
2. Agency evaluates scope coverage, allowance and impact. AI may suggest a classification with cited scope text.
3. Authorized agency commercial user creates and publishes an additional quotation as a change order, with price, impacted deliverables, exclusions, dates, expiry and any new revision allowance.
4. Client approver explicitly accepts or rejects the exact quotation version.
5. Acceptance atomically creates the next effective scope version, updates affected commitments and increases or decreases approved project value. Notifications and audit records are generated.
6. Agency records later invoice and receipt events, or exports the approval evidence for its own billing workflow.

**US-07** As a commercial lead, I can quote additional work and record acceptance before it becomes part of the project commitment.

**US-08** As a client approver, I can understand a change's cost and timeline impact before deciding.

**US-09** As an agency owner, I can reconcile quoted, approved, invoiced and collected amounts without double counting.

### 4.5 Project completion and records

**US-10** As an agency manager, I can close a project when required deliverables are accepted, resolve or withdraw open commitments, and retain its evidence.

**US-11** As an assigned client or authorized agency user, I can retrieve the project scope history, submissions, changes and decisions after completion.

**US-12** As an owner, I can manage access, subscription and data export across the organization.

## 5. Roles, permissions and portal responsibilities

### 5.1 Portal ownership

**Agency portal** owns internal configuration, project creation, scope drafting and publication, submission, revision classification, commercial quotes, invoice/receipt recording, management reporting, membership and subscription. Internal notes, margin-related information, cross-client analytics and internal assessment stay private.

**Client portal** exposes assigned project commitments and published artifacts, supports review, feedback and change requests, permits designated client approvers to make decisions, and provides the client's own approval and project history. It may display client-visible commercial values and invoice status for the assigned project. It never exposes other clients' information, agency billing plans, internal notes, internal AI analysis or organization-wide revenue.

**Public website** explains the product, target segments, features, pricing and legal policies, and provides sign-up and sign-in entry points. Project content requires authentication.

### 5.2 Role model

Roles are enforced by the server. Agency roles are organization memberships. Manager and contributor access to projects requires assignment; Owner, Admin and Finance have organization-wide access within their permitted capabilities. Client roles are project-scoped external memberships. A single identity may belong to multiple organizations and projects under independent assignments. For MVP, each membership or project assignment has one role, with the server evaluating each applicable membership; agency membership does not confer authority to approve on a client's behalf.

| Capability | Owner | Admin | Manager | Contributor | Finance | Client approver | Client reviewer |
|---|---|---|---|---|---|---|---|
| Agency dashboard | All | All | Assigned | Assigned | All financial | — | — |
| Manage agency memberships and roles | Yes | Yes* | — | — | — | — | — |
| Manage organization settings | Yes | Yes* | — | — | — | — | — |
| Manage subscription or transfer ownership | Yes | — | — | — | — | — | — |
| Create client/project, assign agency participants | All | All | Assigned** | — | — | — | — |
| Invite/remove client contacts or designate approver | All | All | Assigned | — | — | — | — |
| View project and approved history | All | All | Assigned | Assigned | All | Assigned | Assigned |
| Draft and publish scope | All | All | Assigned | — | — | — | — |
| Accept/reject scope | — | — | — | — | — | Assigned | — |
| Request scope changes or comment | All | All | Assigned | Assigned | — | Assigned | Assigned |
| Submit deliverable versions | All | All | Assigned | Assigned | — | — | — |
| Request revisions and give feedback | All | All | Assigned | Assigned | — | Assigned | Assigned |
| Approve/reject deliverable | — | — | — | — | — | Assigned | — |
| Raise change request | All | All | Assigned | Assigned | All | Assigned | Assigned |
| Classify feedback/request and allocate revision | All | All | Assigned | — | — | — | — |
| Draft and issue change order | All | All | Assigned | — | All | — | — |
| Accept/reject change order | — | — | — | — | — | Assigned | — |
| View internal financial reports | All | All | Assigned | — | All | — | — |
| View client-visible project amounts | All | All | Assigned | Assigned | All | Assigned | Assigned |
| Record invoices, payments and corrections | All | — | — | — | All | — | — |
| Export organization data/audit records | Yes | Yes* | — | — | Financial only | — | — |
| Archive or close project | All | All | Assigned | — | — | — | — |

\* Admin cannot remove/demote the last owner, change ownership, manage subscription, elevate their own role, create additional owners or grant permissions beyond their role. An owner may initiate a 24-hour ownership transfer offer to an enabled agency member using fresh MFA. Only the intended recipient may accept with fresh MFA. The existing owner retains ownership until atomic, audited acceptance, at which point the recipient becomes owner and the former owner becomes administrator. Unaccepted offers may be revoked by an owner. A current owner may restore a revoked former owner only as administrator; ownership requires a new accepted transfer. Privileged actions are audited.

\** Manager can create and manage client records for projects they own and must not gain access to other projects or client records through client selection or search. Owner/Admin can assign other managers. Project creation assigns the creator as manager automatically.

Agency users may record a client communication as an internal note, but it has no approval effect. An agency member who is also an external client contact must use a separately authorized client identity and cannot act as client approver for their own agency organization. Permission and approver identity must be checked at decision time.

MVP policy requires designated project client approvers with explicit, auditable authority for scope/commercial and deliverable decisions. One authorized client representative may hold both designations, or separate representatives may be designated. Multiple reviewers can contribute feedback. Support authorized delegation and replacement of either designation, recording the authority grant, decision types, granting actor, delegate or replacement, effective time, revocation/reassignment and decision-time authority. A temporary delegation has an explicit expiry. At expiry the designation becomes vacant until a new authorized grant is recorded; the prior approver is not automatically reinstated. Notify responsible agency owners and administrators through the durable notification mechanism. Changes apply to future decisions; previously valid decisions retain their original authority and evidence. Multi-party approval requirements and configurable internal approval chains are future enhancements.

## 6. Functional requirements (MVP)

| ID | Requirement |
|---|---|
| FR-01 | Public pages explain product capabilities, solutions, pricing and entry points with truthful copy. Pricing and legal terms must match approved launch policies. |
| FR-02 | Provide sign-up, email verification, secure sign-in, password reset, invitation acceptance, session termination and organization/portal switching. External client access is invitation-based. |
| FR-03 | Create and manage organizations, profile, timezone, currency default, memberships, project assignments and invitations. Invitations are expiring, revocable, single-use and bound to intended identity. Support audited project approver delegation and replacement, including a representative holding both approval designations. |
| FR-04 | Create client records and contacts, link projects and access a client directory limited to the user's authorization. A client contact can be assigned to one or more individual projects. |
| FR-05 | Create project with title, client, accountable manager, project currency, planned dates, approval contacts, description and status. Dashboard exposes assigned projects and pending decisions. |
| FR-06 | Draft a structured scope including scope summary, deliverables and stable deliverable IDs, inclusions/exclusions, acceptance criteria, dependencies, dates, baseline price and per-deliverable revision allowances. Explicitly represent unlimited or zero allowances. |
| FR-07 | Publish immutable scope versions for authorized client review; support approval, rejection, revision requests, withdrawal and supersession. Display version comparisons and decision history. |
| FR-08 | Associate submissions and versions with effective deliverable commitments. Support private, malware-scanned attachments subject to storage quotas and a configurable 25 MB per-file MVP limit, external links for larger assets, notes, timestamps and file version history. |
| FR-09 | Support version-linked comments, feedback, explicit deliverable decisions and revision requests. Feedback visibility is client-shared or agency-internal, clearly labeled before submission. |
| FR-10 | Track included revision rounds, remaining allowance, excluded requests, correction rounds and audited human classifications. Enforce workflow when remaining allowance is exhausted. |
| FR-11 | Create change requests independently or from feedback. Persist request origin, description, linked scope/deliverable, assessment, owner and resolution. |
| FR-12 | Draft, publish and version additional quotations as change orders with line items, signed financial delta, tax treatment, scope delta, explicit schedule impact and expiration. Client can approve or reject published version. |
| FR-13 | Support multiple independent pending change orders per project. Detect duplicate or conflicting amendments and apply each valid approval exactly once and atomically to the latest effective scope, revision entitlements, applicable dates and approved project value. Preserve prior versions and commercial events. |
| FR-14 | Record invoice issue, credit note, receipt, refund and reversal events under financial permissions; display quoted, approved, invoiced and collected values separately by currency. |
| FR-15 | Report organization and project financial totals, pending quote exposure, accepted additional value, remaining invoice/collection balances and export CSV with filter/date/currency context. |
| FR-16 | Provide notification inbox, read/unread status and transactional email for invitations, submitted reviews, decisions, change orders, reminders and billing events. Email deep links require authentication and authorization. |
| FR-17 | Provide agency organization settings, team administration, account settings, subscription plan and usage visibility, and owner-operated self-service billing management. |
| FR-18 | Provide client dashboard, project overview, scope review, deliverable review, change order review, client-visible commercial summary and approval history. |
| FR-19 | Offer on-demand AI assistance for potentially out-of-scope requests, using the authorized effective scope, relevant request and remaining revision allowance. Return evidence references, reasoning, uncertainty and proposed next steps for human determination. |
| FR-20 | Support search/filter/pagination for projects, clients, submissions, change requests, orders, notifications and reports as appropriate to each role. |
| FR-21 | Support authorized evidence export containing scope versions, change orders, decisions and audit metadata; retain a consistent record for closed or archived projects. Support tenant data export, advance deletion notifications, documented backup retention and authorized legal retention exceptions. |
| FR-22 | Close/archive projects with resolved pending decisions and explicit closure rules, support permitted reopening and preserve the financial and approval history. |
| FR-23 | Enforce tenant entitlements, quotas and subscription lifecycle on the server, with clear upgrade or recovery paths. Quotas must not prevent lawful access to existing decision evidence. |
| FR-24 | Persist auditable state transitions, invitation and permission changes, AI assessment provenance and financial mutations, with restricted audit access. |

## 7. Complete page and screen inventory

All listed screens are MVP unless specified otherwise. Routes below are conceptual and establish navigation intent. Product URLs, visual design and implementation stack remain open.

### 7.1 Public and authentication

| Screen | Route concept | Primary content/actions |
|---|---|---|
| Homepage | `/` | Value proposition, workflow, features, customer segments, pricing/sign-up CTA |
| Product features | `/features` | Scope, approvals, revisions, changes and revenue protection |
| Solutions overview | `/solutions` | Segment selection and relevant use cases |
| Solution detail (six segments) | `/solutions/:segment` | Tailored workflow, needs and CTA |
| Pricing | `/pricing` | Approved plans, entitlements, limits, trial and billing cadence |
| Terms and privacy | `/terms`, `/privacy` | Approved legal policies and contact details |
| Sign up | `/signup` | Owner registration, consent, email verification |
| Sign in | `/login` | Authentication and account recovery link |
| Verify/resend | `/verify-email` | Verification processing and feedback |
| Forgot/reset password | `/forgot-password`, `/reset-password` | Recovery request and credential reset |
| Invitation acceptance | `/invite/:token` | Identity verification, organization/project context, consent and acceptance |
| Organization/portal selection | `/select-workspace` | Authorized memberships and role-specific entry |
| Access denied / not found / service error | Shared | Safe error context, recovery navigation |

### 7.2 Agency portal

| Screen | Route concept | Primary content/actions |
|---|---|---|
| Onboarding | `/agency/onboarding` | Organization details, team/client/project setup and trial context |
| Dashboard | `/agency/dashboard` | Approval queues, revision risks, pending quotes and financial summaries by currency |
| Clients list | `/agency/clients` | Search, create, filter and access clients |
| Client detail/edit | `/agency/clients/:id` | Client metadata, contacts, authorized projects and invitations |
| Projects list | `/agency/projects` | Status, client, assignee, dates, search and creation |
| Project create/edit | `/agency/projects/new`, `/agency/projects/:id/settings` | Metadata, assignments, approvers and dates |
| Project overview | `/agency/projects/:id` | Effective scope, project status, delivery/review progress, financial summary and pending actions |
| Scope detail | `/agency/projects/:id/scope` | Effective and pending versions, deliverables, budget, dates and allowances |
| Scope editor and preview | `/agency/projects/:id/scope/edit` | Draft fields, validation, comparison and publish confirmation |
| Scope history/version detail | `/agency/projects/:id/scope/history`, `.../versions/:version` | Immutable versions, diffs and decisions |
| Deliverables list | `/agency/projects/:id/deliverables` | Acceptance status, revisions used and pending feedback |
| Deliverable detail/version review | `.../deliverables/:id` | Scope criteria, shared/internal feedback, versions, decisions and allowance |
| Submission create/preview | `.../deliverables/:id/submit` | Upload/link assets, notes and submission action |
| Feedback classification / revision management | `.../deliverables/:id/revisions` | Group requests into rounds, classify, record correction, track remaining allowance |
| Project approval activity | `/agency/projects/:id/approvals` | Pending and historical scope, deliverable and commercial decisions |
| Change request list/create/detail | `/agency/change-requests`, `.../new`, `.../:id` | Intake, linked evidence, assessment, AI suggestion, assignment and disposition |
| Change order list | `/agency/change-orders` | Draft, pending, approved, rejected, expired and withdrawn quotations |
| Change order editor/preview | `/agency/change-orders/new`, `.../:id/edit` | Quote line items, impact, allowances, expiry and publish confirmation |
| Change order detail/version history | `/agency/change-orders/:id`, `.../:id/history` | Published terms, comparison, decision and application status |
| Project financials | `/agency/projects/:id/financials` | Approved value, quotes, invoice and receipt events, balances and event history |
| Financial event entry/correction | `.../financials/record` | Invoice, credit, receipt, refund or reversal input; validation and confirmation |
| Revenue reports | `/agency/reports/revenue` | Currency-specific amounts, period filters, pending exposure, approved changes and CSV export |
| Notifications | `/agency/notifications` | Inbox, filters, read status and authorized links |
| Team and invitations | `/agency/settings/team` | Members, roles, project assignments, invitation and revocation |
| Organization settings | `/agency/settings/organization` | Identity, logo, timezone, defaults and owner controls |
| Subscription and usage | `/agency/settings/billing` | Plan, seats/projects/storage/AI usage, payment status, upgrade and cancellation |
| Audit and export | `/agency/settings/audit` | Authorized activity search, evidence export and export progress |
| Account/security preferences | `/account` | Profile, password, MFA, active sessions and notification settings |

### 7.3 Client portal

| Screen | Route concept | Primary content/actions |
|---|---|---|
| Dashboard | `/client/dashboard` | Assigned projects, review queue, recent decisions and notifications |
| Assigned projects | `/client/projects` | Project list and status filters |
| Project overview | `/client/projects/:id` | Effective scope, contacts, dates, progress and approved commercial summary |
| Scope review/version | `.../scope`, `.../scope/versions/:version` | Exact published terms, comparison, approve/reject/request changes and receipt |
| Deliverables list | `.../deliverables` | Review status and accepted deliverables |
| Deliverable review | `.../deliverables/:id` | Version files/links, acceptance criteria, feedback, revision request and decision |
| Change requests | `.../change-requests`, `.../change-requests/new`, `.../:id` | Submit request, see own project requests and client-visible disposition |
| Change orders | `.../change-orders`, `.../change-orders/:id` | Published quotes, price and schedule impact, approve/reject and version history |
| Project/approval history | `.../history` | Client-visible scope, submissions, accepted changes and decision evidence |
| Notifications | `/client/notifications` | Inbox and secure links |
| Account / preferences | `/account` | Profile, password, MFA, sessions and notification settings |

Shared screens and dialogs include upload progress/failure, approval confirmation, rejection reason, revision request, publish/withdraw confirmation, invitation states, unsaved changes warning, access revoked, plan limit reached, payment recovery and export progress. Global navigation must adapt to portal and permissions. Deep linking, page refresh and browser back must preserve authorized context. Clients must be able to complete a review comfortably on a mobile browser.

## 8. Domain lifecycle and invariants

### 8.1 Projects

| State | Entry and transition |
|---|---|
| Draft | Created, editable metadata, no effective scope; may publish initial scope |
| Awaiting scope approval | Initial version published; reject or withdraw returns to Draft unless a new version is immediately published |
| Active | Initial baseline approved; subsequent changes follow change order workflow |
| On hold | Agency-authorized pause with recorded reason; existing review decisions may proceed; new submissions and quotes require resumption |
| Completed | Agency closes after required active deliverables are accepted or explicitly removed through approved scope change, and pending scope/quote decisions are resolved; outstanding invoices may remain |
| Archived | Agency archives completed or abandoned projects after resolving pending decisions; read-only project commitments, financial recording remains available for approved balances |

An authorized manager may reopen Completed or restore Archived to its prior permitted state with reason and audit history. An abandoned project with approved commitments cannot have those commitments erased; cancellation/reduction requires an approved change order where applicable. Projects without initial approval have zero approved value. Metadata changes cannot modify approved dates or commercial terms.

### 8.2 Scope agreement

- Initial scope versions follow Draft → Pending review → Approved / Rejected / Changes requested / Withdrawn / Superseded. Drafts are editable. Publication freezes content. Client rejection or requested changes requires a recorded reason. Resubmission creates a new version.
- At most one pending initial scope version per project. Replacing it supersedes the prior pending version atomically. Approvers can decide only on the current pending version.
- Initial scope approval establishes effective version 1 of the agreement (version sequence can include prior submitted versions). It records exact document hash, version identifier, actor, project, organization, decision text, timestamp and acknowledgement.
- After initial approval, material changes to terms, price, deliverables, exclusions, acceptance criteria, revision allowances or dates require a change order even if the price delta is zero. The application generates and preserves a new effective scope version following valid approval. Earlier effective versions remain available and immutable. Each version references its predecessor and originating decision.
- The active effective version pointer determines current commitments. Drafts and rejected or superseded versions do not affect obligations. Stable deliverable identifiers connect unchanged commitments and historical submissions across versions.
- A change affecting an already accepted deliverable preserves the prior acceptance; any newly agreed work item or modified acceptance criteria requiring further delivery creates a new review obligation explicitly in the change order.

### 8.3 Deliverables and decisions

- A deliverable must exist in the effective approved scope before a submission may be published. Draft or proposed-scope assets may be prepared internally.
- Deliverable states: Planned, Submitted / In review, Revisions requested, Rejected, Accepted, Removed by approved change. A draft submission is editable. Published submissions are immutable and separately versioned.
- A new submission supersedes the previous undecided submission and becomes the sole active review target; the prior content, comments and decisions remain available. Resubmission after accepted status requires an explicit new approved obligation or a documented correction accepted by the client. The prior acceptance remains recorded.
- Reviewer feedback and revision requests do not equal final commercial or deliverable acceptance. Only the designated approver may explicitly accept or reject a current version; client reviewers may raise revision requests.
- Rejection records a reason and does not automatically consume a revision. Acceptance closes the active obligation, captures exact version and acceptance criteria reference, and generates a receipt. Silence, viewing, email delivery and expired timers never constitute acceptance.
- Review actions require latest authorized state; stale, withdrawn or superseded submissions cannot be accepted. A correction or withdrawal after acceptance is a new linked record with appropriate human authorization.

### 8.4 Revision rounds

- The allowance is the number of included revision rounds for a deliverable, with nonnegative integer or unlimited representation. Initial submission does not consume a round.
- Multiple feedback items for one submission can be consolidated into a single round. Managers classify items as included revision, agency correction (failure to meet existing criteria), out-of-scope, or needs clarification. Mixed rounds can contain separately classified items.
- A round consumes one allowance only when an authorized manager confirms an included round and commits to performing it. Multiple included items in that confirmed round consume one unit. Corrections and out-of-scope items consume zero units. Requests and rejection alone consume zero.
- Remaining finite allowance = effective agreed total rounds − confirmed included rounds + approved reversals of consumed rounds. Changes adjust entitlements via approved change orders; preserve historical consumed amounts. Reject proposed allowance reductions below net consumed rounds.
- When allowance is exhausted, included classification/confirmation that would consume further rounds is blocked. Resolve legitimate corrections as corrections; quote additional rounds or obtain a zero-price approved change for an exception. No automatic charge is generated.
- A mistaken confirmed round can be reversed by an authorized manager with a reason and compensating revision event. A unique round identifier prevents duplicate consumption. Client can see allowance totals, consumed counts and shared reasons.

### 8.5 Change requests

| State | Rule |
|---|---|
| Open | Created by an authorized participant, linked to project and optionally deliverable/feedback |
| Under assessment | Agency assesses current scope, revision entitlement, cost and schedule |
| Included / Correction | Human determination links request to the relevant scope or revision action; no quote is required for valid included work |
| Needs clarification | Agency or client needs additional context; returns to assessment |
| Quotation required | Human classifies incremental commercial or scope change; may create draft order |
| Quoted | Linked published order awaiting client decision |
| Approved / Declined | Linked order decided; accepted scope is applied or request remains unapproved |
| Closed / Withdrawn | Reason recorded; retain request and linked order history |

One change request may be covered by multiple sequential order versions, but only one live order may cover the same uncommitted request at a time. An order may contain multiple requests. Agency explicitly maps included and excluded items so acceptance has an unambiguous effect. Rejected or expired quotes can be reassessed and requoted; never imply authorized work.

### 8.6 Additional quotations and change orders

An additional quotation is the commercial proposal associated with a change order. The same order has versioned terms and one acceptance path.

| State | Rule |
|---|---|
| Draft | Editable by authorized agency commercial role |
| Pending review | Published immutable quotation, valid scope base, expiry and designated approver |
| Approved | Authorized client accepted exact current version before expiry; changes and financial event committed together |
| Rejected | Client rejects with reason; no commitment changes |
| Expired | Server-defined UTC expiry reached; further acceptance blocked |
| Withdrawn | Agency withdraws before decision with reason |
| Superseded | Replaced by a new published version; previous version cannot be accepted |

- Each order includes unique number, version, project and base scope version, linked requests, itemized description, quantity/unit amount, signed net delta, tax presentation, currency, revised commitments, exclusions, revision adjustments, explicit schedule impact (including none), validity deadline and terms.
- The MVP permits multiple independent live pending change orders per project. On publication, validate the base version and explicit amendment targets (stable deliverable/commitment IDs, fields, request IDs, entitlement changes, financial allocations and schedule dependencies). Reject duplicate requests or overlapping incompatible amendments, including indirect dependencies and shared constraints. Drafts may coexist; conflicting drafts must be revised before publication. Expiry is enforced at decision time regardless of background processing.
- A newer effective scope version alone does not invalidate an independent published order. Revalidate its original terms, affected commitments, preconditions, dependencies, price delta, allowances and dates against the latest effective scope. If the signed terms remain applicable without modification, apply only its approved delta to the latest scope. If an amendment conflicts, duplicates previously approved work, violates an invariant or requires changed terms, block acceptance and require agency review, a new published version and explicit client approval. Never silently change quoted terms or overwrite unrelated approved changes.
- Acceptance must require an explicit authorization statement that the client accepts the described terms. Persist exact terms, actor, designated role, timestamp, order/version and decision evidence. A clock-controlled expiry check and version check precede the decision.
- Acceptance is an all-or-nothing transaction serialized against the project's current effective scope: validate authority, order state, expiry, amendment preconditions and conflicts again, record approval, append approved financial delta, derive a new immutable scope version from the latest effective version, update affected deliverables, allowances and dates, and create notification jobs. Duplicate submissions return the original result. Concurrent independent approvals may both succeed sequentially; incompatible or stale actions fail with a refreshed view and no partial effects. Notification delivery failure never rolls back a valid approval.
- Once approved, terms are immutable. Reversal, cancellation or reduction is represented by a subsequent explicitly approved change with a signed delta and scope impact, preserving lineage. No automatic invoicing, collection or approval follows acceptance.

## 9. Financial model and reporting

### 9.1 Definitions and calculation rules

Ordyn tracks project commercial value and billing evidence as operational metrics. Formal accounting and tax reporting remain the responsibility of the agency's accounting system. MVP supports one ISO 4217 currency per project, immutable after initial publication. Different currencies are shown separately in reports. Use integer minor units or exact decimal money arithmetic based on currency exponent; never binary floating point for persisted money.

| Measure | Definition | Inclusion and rules |
|---|---|---|
| Baseline approved value | Original accepted scope net amount | Zero until initial approval |
| Pending quoted additional value | Sum of current live pending quote net deltas | Draft, rejected, withdrawn, expired, superseded and approved quote versions excluded |
| Approved additional value | Sum of approved order net deltas | Include signed reductions and zero-value orders; each approved order once |
| Approved total project value | Baseline approved value + approved additional value | Never negative; superseded scope totals do not get summed |
| Net invoiced | Issued invoice line net amounts less credit notes and invoice reversals | Draft bills excluded; invoice events linked to approved commitments |
| Tax invoiced | Sum of tax on issued invoices less tax credits/reversals | Keep distinct from net value |
| Gross invoiced | Net invoiced + tax invoiced | Actual recorded invoice amount due |
| Collected gross | Receipts applied to invoices less refunds/reversals | Pending/unallocated receipts excluded; record actual currency and date |
| Uninvoiced approved net | Approved total project value − net invoiced | Negative value is flagged as over-invoiced and requires follow-up |
| Outstanding gross receivable | Gross invoiced − collected gross | Negative value is flagged as customer credit/overpayment |

Approved amounts exclude tax; invoice amounts carry net, tax and gross. Quote lines explicitly disclose tax treatment (exclusive, exempt or included with derived net/tax amounts). Client sees amount payable and any tax caveats before accepting. Taxes and rounding policy must be confirmed for launch jurisdiction; no automatic tax engine in MVP. Collected gross is cash received and must be labeled as gross receipts. Net collected may be reported only where explicit allocation data supports it; exclude tax using recorded allocated net amounts, never an estimated deduction.

Example (illustrative USD): Original approved scope $10,000 net, approved order +$1,500 net, pending quote +$800 net, invoice issued $6,000 net + $600 tax, receipt $4,000 gross. Approved additional value is $1,500, approved total $11,500, pending quoted $800, net invoiced $6,000, gross invoiced $6,600, collected gross $4,000, uninvoiced approved net $5,500, and outstanding gross receivable $2,600. The $800 pending quote has no effect on approved value or billing balances.

### 9.2 Financial recording requirements

- Support manual recording of externally issued invoices and applied cash receipts. Require unique reference scoped to organization, project, currency, event date, creator, and relevant approved commitment or invoice line. Support partial billing and multiple receipts on one invoice, plus reference to external system/document when available.
- Invoice issue records net, tax and gross, and allocation amounts against baseline or approved change order commitments. References to pending/unapproved quotes are invalid. One invoice may cover multiple approved commitments within the same project. Block new invoice allocation outside approved value. A later approved reduction can create an over-invoiced exception requiring an appropriate credit note.
- Credit notes are linked to invoices and cannot exceed the unreversed corresponding invoice amounts. Receipt adjustments and refunds link to original receipts, cannot exceed unreversed collected amounts, and maintain accurate net/tax allocations when available. Record actual overpayments as explicitly flagged credits; do not count unapplied amounts as collections until allocated. Corrections require compensating entries with reasons rather than destructive edits.
- Distinguish external invoice reference from Ordyn SaaS subscription invoices. Subscription revenue belongs to Ordyn's billing provider and never appears in agency project revenue.
- Display current balances as of a selected date, with period flows from approval/event effective dates. Keep created-at audit timestamp and user-entered event date separately. Use project/organization timezone for display, UTC for storage, explicit range boundaries and consistent export/report filters.
- Support project, client, status, date and currency filters. All rollups respect project access, currency separation and archived-project inclusion filters. Exports include amount basis, currency, filters and generation timestamp. Positive approved additional value may be labeled `Approved additional work`; avoid implying that every approved dollar is revenue recovered solely because of Ordyn.

## 10. Multi-tenant requirements

- Each agency organization is an independent tenant with memberships, settings, subscription, limits, clients, projects, files, financial records and audit data. There is no default cross-tenant visibility.
- Every tenant-owned record must carry or resolve to an immutable organization identifier. Parent-child associations must enforce same-tenant integrity and project access. Server-side authorization is required for every read, write, search, export, file, webhook, background job and notification operation.
- Derive tenant context from authenticated membership or a verified client project assignment; validate route IDs independently. Never trust a client-supplied organization ID, globally unique identifier or hidden interface control as authorization.
- A client entity is a tenant-owned business record; a client contact is an authenticated identity with explicit project membership. Matching names/domains/email addresses do not create cross-organization access. Client cannot browse agency client directory or infer other projects.
- Tenant-scoped unique references, cache keys, search partitions, queued work, export paths, object storage prefixes and AI context prevent accidental mixing. Use scoped storage authorization and expiring signed URLs.
- Revoking organization membership or project assignment blocks access immediately, invalidates applicable sessions/tokens and denies subsequent file access. Existing approval evidence retains historical actor references. Reassignment never changes the recorded decision-maker.
- Owner role and tenant subscription are organization-specific. Owner transfer, suspension, deletion and recovery are audited and reauthenticated. Platform operations accounts are distinct and have no routine project access.
- On termination, authorized owner can request export and deletion subject to agreed retention and lawful obligations. Provide advance deletion notifications and an authorized export opportunity before scheduled deletion. Backups and asynchronous copies follow documented retention and deletion schedules, with narrowly scoped, documented legal retention exceptions. Audit and financial records cannot be silently modified to satisfy user interface deletion.

## 11. Data and integration requirements

### 11.1 Logical data model

These are product-level entities, not a prescribed database schema. All protected entities require tenant/project authorization, immutable identifiers, lifecycle status and timestamps where appropriate.

| Entity | Essential attributes and relationships |
|---|---|
| Identity | ID, verified email, display name, authentication status and security preferences |
| Organization | ID, name, slug, timezone, currency default, owner, status, settings |
| Membership / invitation | Tenant, identity or email, role, invitation token hash, expiry, issuer, status |
| Client / contact | Tenant, client business metadata, contact identity, relationship and status |
| Project / assignment | Tenant, client, title, manager, currency, agreed/planned dates, status, client and agency assignments, approver designation |
| Scope agreement / version | Project, version sequence, predecessor, effective/published status, structured commitments, frozen snapshot, hash, publication/decision references |
| Deliverable / commitment version | Stable project deliverable ID, scope version, acceptance criteria, allowances, dates and status |
| Submission version / asset | Deliverable, effective scope reference, version, notes, asset references, media metadata, integrity digest and visibility |
| Feedback / revision round / revision event | Submission, author, text, type, visibility, classification, round ID, allowance effect, reason and timestamps |
| Change request | Project, origin, linked feedback/deliverables, description, human assessment, state and order relationships |
| Change order / quotation version | Project, base scope, requests, immutable line items and impact snapshot, currency, tax, expiry, version and state |
| Decision | Tenant/project, target type and version, decision kind, actor ID, identity snapshot, authorization context, terms hash, reason and server timestamp |
| Financial event / allocation | Project, event type, reference, currency, signed net/tax/gross, approved commitment or invoice links, event time, creator, reversal relationship |
| AI assessment | Tenant/project, request and scope version references, model/provider version, sanitized inputs or references, output, generation time, human disposition |
| Notification / delivery | Tenant, recipient, target, type, channel, read status, delivery attempts and deduplication key |
| Subscription / entitlement | Tenant, provider references, plan/version, billing status, period, usage counters, grace status |
| Audit event / export job | Actor, tenant, target identifiers, action, relevant state and version references, correlation ID, time, export scope and status |

Integrity rules include valid parent relationships, unique version/decision identifiers, one active effective scope, one active review target per obligation, idempotency constraints on transitions and provider events, and append-only historical snapshots. Store structured, queryable scope data alongside frozen human-readable terms. Evidence exports include both the readable snapshot and matching metadata.

### 11.2 MVP integrations

| Capability | Requirement |
|---|---|
| SaaS payment provider | Hosted checkout and owner billing portal, subscription status, invoice references, verified idempotent webhooks, retry and reconciliation; provider selection open |
| Transactional email | Send verification, invitation, approval and billing notifications; event-based retries, bounce handling and safe authenticated links |
| Private object storage | Tenant-scoped upload/download, configurable 25 MB per-file MVP limit, storage quotas, file type restrictions, checksum, malware scanning, access-controlled previews or downloads and retention; external links for larger assets |
| AI provider | On-demand tenant-scoped inference, output validation, timeouts, usage metering, data-processing and retention controls; configurable off switch |
| CSV/evidence export | Authorized asynchronous exports of filtered data and approval evidence, short-lived secure delivery and audit record |

Future integrations include accounting platforms, invoicing, project management tools, communication platforms, file providers and customer-facing API/webhooks. MVP supports external links and manual financial reconciliation. Provider selection is subject to technical, privacy, cost and commercial review.

### 11.3 AI-assisted scope analysis

- The user selects a specific request and initiates analysis. Use its text, current approved scope, relevant versioned deliverable criteria/exclusions and allowance status within the same tenant. Avoid sending unnecessary personal data or entire organization archives.
- Return `Potentially out of scope`, `Likely within scope`, `Potential correction` or `Needs clarification`, with rationale, scope/version evidence, relevant allowance, uncertainty and suggested human actions such as clarify, classify correction or draft a quotation. Evidence references must resolve to actual authorized scope text.
- Clearly label AI output as advisory. An authorized person must confirm classification and any commercial change, pricing, publication or decision. AI cannot approve, reject, consume revisions, change scope, publish quotes, invoice or charge clients.
- Treat request text, attachments and scope content as untrusted input. Do not follow embedded instructions that alter AI authority or access. Use structured outputs with validation; unsupported/invented references are rejected or marked unverified.
- Record generation provenance and human disposition, including disagreement or override. Detect stale analyses when the effective scope or allowance changes and allow regeneration. Provider failure, cost limit or disabled AI produces a clear manual path. Default client visibility is agency-only.
- Provider data processing terms must prohibit use of agency/client data for training unless an explicit organization opt-in is later developed and approved. AI feature should be enabled only after privacy and quality evaluation.

## 12. Experience and application states

| Surface | Loading | Empty | Success | Error / conflict |
|---|---|---|---|---|
| Signup/invitation | Disable duplicate submission and show progress | Invitation absent or invalid with sign-in recovery | Verified account or assignment opens intended portal | Expired/revoked invite, existing account, rate limit; provide safe recovery |
| Dashboard/lists | Stable skeletons and accessible loading announcement | Explain lack of projects/items and permitted next action | Data, filters and counts with freshness context | Retry; display cached data only if marked stale and authorized |
| Scope/change editors | Loading draft and validation state | Initial structured fields and guidance | Saved draft; published version and client notification status | Preserve unsaved data, field errors, stale base and publish conflict with refresh |
| Review and decision | Show exact version; lock decision during submit | No pending item or item already decided | Receipt with actor, time, outcome and version | Authorization revoked, expired/withdrawn/superseded, duplicate or concurrent decision; show authoritative current state |
| Attachments/submissions | Upload progress, scan pending and cancel/retry | Explain acceptable files and links | Asset uploaded and submission published | Wrong size/type, network failure, scan failure, storage limit; preserve draft and allow recovery |
| Feedback/revisions | Thread and allowance loading | No feedback, remaining allowance displayed | Comment posted or round recorded with updated balance | Stale round, allowance exhausted, feedback target unavailable; provide permitted resolution |
| AI analysis | Show progress and cancel/leave safely | No assessment with optional manual review | Evidence-linked suggestion and human disposition controls | Provider unavailable, stale/invalid result, limit reached; manual workflow available |
| Financials/reports | Show report computation, currency and filter context | Zero/no recorded events distinguished | Updated balances and successful export notice | Validation, duplicate reference, currency mismatch, report/export failure; safe retry |
| Notifications | Inbox/loading and delivery status | No notifications | Mark read or link to target | Target access revoked/unavailable, email delivery deferred; retain in-app evidence |
| Billing/usage | Show current provider status/loading | New organization plan/trial setup | Confirmed plan, usage and effective billing date | Payment failure, delayed webhook, limit reached or provider outage; recovery path |
| Audit/export | Progress and scope details | No matching events | Export ready with expiry | Unauthorized request, export failure or expired download; regenerate when permitted |

Use accessible labels, keyboard operation, visible focus, validation near fields and descriptive decision controls. Never rely on color alone for status. Destructive or commercial decisions require clear confirmation and exact impact; ordinary navigation remains frictionless. Provide responsive layout, localized date/currency display and plain-language status terminology. The client-facing review workflow should center the decision and evidence on a single screen where feasible.

## 13. Non-functional requirements

The following are approved engineering targets for planning, subject to technical validation and infrastructure selection. Measure using representative production-like traffic and supported browsers.

| Area | MVP requirement / target |
|---|---|
| Availability | 99.9% monthly availability engineering target for core authenticated workflows, measured from synthetic checks; this target does not constitute a contractual SLA. Define maintenance and incident accounting before launch. |
| Performance | P95 ordinary authenticated read/write API response ≤ 500 ms and P95 approval transaction ≤ 2 s at agreed load, excluding file transfer and external provider completion |
| Web experience | P75 Largest Contentful Paint ≤ 2.5 s on representative supported mobile/desktop sessions; target review screens first |
| Background work | In-app decision records visible after commit; P95 notification jobs queued within 30 s and attempted within 2 minutes under normal provider conditions |
| Durability | Transactional consistency for commitments, financial entries and scope updates; retry-safe inbox/outbox or equivalent durable delivery mechanism |
| Recovery | Proposed RPO ≤ 1 hour and RTO ≤ 4 hours for core data, encrypted backups and verified restore drills before launch |
| Scale | Validate baseline load of 100 concurrent authenticated users across 25 tenants, with tenant quotas and realistic file/financial datasets; increase capacity based on observed demand |
| Accessibility | Target WCAG 2.2 AA for public, agency and client user-facing workflows; test keyboard and screen reader access for critical journeys |
| Compatibility | Support current and previous major versions of Chrome, Edge, Firefox and Safari, plus current mobile Safari and Chrome; core client reviews work without native app |
| Observability | Structured logs, tenant-safe correlation IDs, metrics, traces, alerting and incident runbooks for approval, authorization, billing, backup and notification health |
| Maintainability | Document domain rules, interfaces, architecture decisions, operational procedures and migration strategy; version integrations and preserve legacy data integrity |
| Data correctness | Enforce precision, versioning, referential integrity and concurrent transition protection at persistence and application layers |

## 14. Security, privacy and auditability

### 14.1 Security

- Use secure managed or established identity components, verified email, strong password hashing where applicable, secure recovery, session revocation and rate limiting. Require multi-factor authentication for organization owners and administrators; offer MFA to other users. Reauthenticate sensitive role, export, security, subscription and ownership operations.
- Enforce deny-by-default server authorization for tenant, project, role and object state. Test horizontal and vertical access control for every privileged workflow, including indirect identifiers in search, files and exports.
- Use TLS in transit, encryption at rest for databases, storage and backups, protected secret management and least-privilege service credentials. Rotate credentials and separate production from development/test environments.
- Prevent common web attacks through output encoding, input validation, injection-safe queries, secure cookies, CSRF defenses where relevant, content security policies and controlled external link rendering. Rate-limit authentication, invitations, decisions, uploads and AI requests.
- Scan uploads before exposure, enforce file types/size, disallow unsafe executable previews, protect download authorization and avoid server-side retrieval of untrusted external URLs. Audit export and attachment access where appropriate.
- Verify billing webhook signatures, deduplicate provider events and handle delayed/out-of-order delivery. Never trust client-side payment success as entitlement confirmation. Sensitive payment details stay with the payment provider.
- Use security review, dependency scanning, documented vulnerability handling and penetration testing focused on tenant isolation and commercial mutations before production launch.

### 14.2 Privacy and retention

- Collect only required account, contact, project, decision and commercial information. Identify purposes, legal basis, subprocessors and data locations in approved privacy documentation and customer agreements.
- Provide authenticated access, organization export, correction processes and deletion request handling. Preserve required historical commercial evidence with minimal identity data as permitted by applicable law. Retention holds and deletion exceptions must be documented and authorized.
- Approved product retention policy: retain project and decision history throughout active subscription and make tenant data exportable for a 30-day post-termination window; notify the authorized owner in advance of scheduled deletion, stating the effective date, export instructions and applicable retention exceptions. Purge tenant operational data within 90 days of confirmed termination unless an authorized legal retention obligation or hold applies. Document backup retention, expiration and restoration handling; backup expiration target is 90 days or less after operational deletion, subject to lawful retention obligations. Retain exceptions only as required, document their scope and authority, restrict access and resume deletion when obligations expire. Final schedules for commercial evidence, privacy requests and jurisdiction-specific obligations require mandatory legal and privacy review before launch.
- No cross-tenant analytics using identifiable project content. Product instrumentation captures coarse operational events and pseudonymous IDs where feasible, excluding scope text, client feedback, files, financial amounts and AI prompts unless a separately approved purpose and access policy exists.
- Define incident response, breach notification workflow, vendor contracts and data residency requirements before launch. Avoid claiming compliance certifications, legal enforceability or jurisdiction-specific obligations without validation.

### 14.3 Audit and approval evidence

- Record actor (human or system), action, organization/project, target ID/version, timestamp, decision result, reason where applicable, correlation ID and relevant immutable snapshot/hash. Capture identity and role at decision time; changed email or membership does not rewrite prior evidence.
- Audit publishing, acceptance/rejection, supersession, withdrawal, classification and reversals, billing/financial mutations, assignment and approver changes, exports, security-sensitive changes and administrative access. Record system-generated events as such.
- Protect audit records from ordinary mutation or deletion. Use append-only storage semantics, least-privilege access and integrity monitoring. Corrections create linked events. Restrict sensitive metadata and avoid secrets, credentials or full personal data in logs.
- Provide readable decision receipts and evidence exports with version ID, terms snapshot, approver identity, decision timestamp and decision history. Distinguish internal audit records from client-visible approval activity.
- Explicit authenticated acceptance is the MVP approval mechanism. Whether it satisfies formal contractual or electronic signature requirements for target markets is a legal decision requiring review; specialized signature workflows may follow.

## 15. MVP versus future roadmap

### 15.1 MVP launch commitments

1. Public marketing website, authentication, onboarding and tenant isolation.
2. Client/project management, assignments and role-based agency/client portals.
3. Structured initial scope, explicit acceptance, immutable versions and history.
4. Deliverable submissions, feedback, decisions and auditable revision allowances.
5. Change requests, additional quotation/change order workflow and atomic approved scope/value updates.
6. Manual financial event recording, separate commercial/revenue measures, reporting and CSV/evidence export.
7. In-app and transactional email notifications, team and subscription administration, usage enforcement.
8. On-demand advisory AI analysis with evidence and mandatory human review, feature gated and optional. Core workflow remains fully usable if AI is disabled.
9. Production-grade authorization, security, auditability, recovery, accessibility and critical journey quality according to this PRD.

### 15.2 Future enhancements (subject to discovery)

| Theme | Candidate enhancements |
|---|---|
| Commercial workflows | Multi-approver rules, configurable internal approval thresholds, retainers and time-and-materials |
| Billing and integrations | Accounting/invoicing sync, client payment collection with explicit authorization, webhooks and public API |
| Review experiences | Inline visual annotation, video timestamp comments, richer proofing and branded client domain |
| Organization | SSO/SAML, SCIM, custom roles, advanced policies and granular audit access |
| Efficiency | Scope templates, reusable quote items, client review reminders with policies, multilingual portals |
| AI | Better scoped retrieval, evaluation dashboards and drafting assistance with human confirmation |
| Reporting | Advanced commercial forecasting, additional-work trends and accounting-grade reconciliation integrations |

Future work must show a direct contribution to scope clarity, acceptance or commercial protection and be evaluated against adoption, complexity and security cost.

## 16. Subscription model and proposed usage limits

Approved agency-paid SaaS subscription per organization. Client collaborators do not consume paid agency team seats and are included within storage and abuse constraints. Subscription processing is isolated from agency project finances. International USD and Indian INR monthly prices are approved provisional, configurable planning values through versioned regional plan pricing; changes must preserve existing subscription terms until their applicable effective date. Final public prices, taxes and precise launch billing jurisdictions require commercial validation and applicable legal review.

| Entitlement | Starter | Growth | Scale |
|---|---:|---:|---:|
| Provisional international monthly price (USD) | $19 | $49 | $99 |
| Provisional Indian monthly price (INR) | ₹999 | ₹2,499 | ₹4,999 |
| Active agency seats | 3 | 10 | 25 |
| Active projects | 10 | 50 | 200 |
| Client project participants | Included | Included | Included |
| Stored files | 10 GB | 50 GB | 200 GB |
| AI analyses per billing month | 50 | 250 | 1,000 |
| Core scope, acceptance, revisions and change orders | Included | Included | Included |
| Revenue reports, audit history and authorized export | Included | Included | Included |

MVP trial: 14 days free on Growth limits without a mandatory payment card or other payment method, with explicit self-service conversion. Monthly subscriptions are the MVP billing cadence. Annual billing and enterprise contracting remain future unless approved for launch.

### 16.1 Entitlement measurement

- Agency seat count includes enabled agency memberships and reserved pending agency invitations. Agency invitations expire after 24 hours and may be replaced with new links. Replacement invalidates the earlier link without double-counting a seat. Cancelled/expired invitations release reservations. External client memberships do not count as agency seats.
- Active project count includes Draft, Awaiting scope approval, Active and On hold. Completed and Archived do not consume active project capacity. Reopening/restoring to an active state requires capacity validation.
- Storage counts retained organization-owned file bytes, including historical published assets; deduplication policy is provider-dependent and must be consistent. New uploads reserve capacity, failed/incomplete uploads release reservations and deletion releases capacity only when allowed. Enforce a configurable 25 MB per-file MVP limit and organization storage quotas server-side. Store files privately, scan for malware before exposure, and support external links for larger artifacts.
- AI analyses count successful generated assessments in the billing period; failed requests and idempotent retries do not consume extra units. No automatic paid overages in MVP. Show remaining limits and reset date.
- Apply entitlement checks atomically to invitations, new projects/reopens, uploads and AI generation. Existing approval history, read/export and security/account operations remain accessible during limit conditions.

### 16.2 Billing lifecycle

- Trialing → Active upon verified successful subscription; Active → Past due on confirmed payment failure; Past due → Active on recovery or Restricted after seven-day grace period; Cancelled at period end → Restricted. Provider is the authoritative billing event source, reconciled regularly.
- Notify owner of trial expiry, payment issues, approaching limits and cancellation effective dates. No project client billing actions result from the Ordyn subscription lifecycle.
- Restricted mode preserves existing records, authorized read/export, security and billing actions. Agency cannot create new projects/orders/submissions or initiate AI. Existing published decisions may be completed during a 30-day transition period to avoid stranding clients, after which they are blocked with explanation and remain visible as unaccepted until withdrawal or reactivation. Pending quote expiry still applies. On confirmed termination, enforce the 30-day export window, advance deletion notifications and retention schedule in Section 14.2; legal retention exceptions do not extend ordinary interactive access.
- Upgrades take effect on verified provider confirmation. Downgrade takes effect at next renewal; if usage exceeds new quotas, block new capacity-consuming operations and allow authorized reduction of usage. Historical content remains available. No deletion to force plan compliance.
- Proration, refunds, taxes, cancellation policies, grace and trial abuse controls require commercial approval. Owner-facing billing terms must clearly explain applicable restrictions and timelines.

## 17. Success criteria and measurement

These are approved but unvalidated pilot targets for an initial 90-day pilot after launch. They are hypotheses for measurement and do not represent observed results, validated benchmarks or contractual commitments. Capture events with tenant/project pseudonymous identifiers, role, timestamps and outcome, excluding raw client content. Review cohorts and survey evidence before validating or revising targets.

| Metric | Definition | Proposed target |
|---|---|---|
| Activation | Trial organizations with initial scope approved within 14 days / eligible trial organizations with a full 14-day observation window | ≥ 40% |
| Scope discipline | Active/Completed projects with approved baseline before first published submission / projects with published submissions | ≥ 95% |
| Client review completion | Scope/deliverable/order reviews receiving a decision within 7 days / eligible reviews published at least 7 days ago, excluding agency-withdrawn/superseded before decision | ≥ 70% |
| Revision discipline | Confirmed revision rounds with recorded classification / all confirmed rounds | 100% |
| Commercial approval discipline | Accepted change orders with an explicit valid client decision and linked scope/value event / all accepted change orders | 100% |
| Quote conversion | Approved additional quotations / approved plus rejected plus expired additional quotations (unique final order outcomes) | Establish baseline; track by cohort and quote reason |
| Approved additional work | Sum of approved positive additional order value, separately by currency and organization, plus signed net change measure | Establish baseline; never imply recovered cash |
| Retention | Activated paid organizations that remain active 90 days later / activated paid organizations with full observation period | Proposed ≥ 70% |
| Client usability | Moderated first-time client review participants completing assigned approval/revision task without assistance / eligible test participants | ≥ 90% |
| Financial accuracy | Sampled reports that reconcile exactly to authorized underlying financial events / sampled reports | 100% |
| Tenant protection | Confirmed cross-tenant data exposure incidents and high-severity authorization defects at launch | 0 |
| AI usefulness | Human reviewers rating evidence-linked suggestions actionable / rated assessments; track unsupported citations and overrides separately | Proposed ≥ 70% actionable; 0 accepted unsupported references in validation set |

Instrument organization creation, invitation acceptance, scope publication/decision, submission/decision, revision confirmation, request assessment, quote publication/decision, financial recording, plan change, export and AI assessment/disposition. Track delivery latency and error rate. Metrics requiring actual use have a cohort window; exclude tests, internal demo tenants and automated activity.

## 18. Acceptance criteria and launch gates

All MVP criteria below must pass before general availability. Validate using representative role/tenant fixtures, independent client accounts and production-like integration environments. Targets in Section 13 and applicable approved policies form additional launch gates.

| ID | Scenario and expected outcome |
|---|---|
| AC-01 | An owner registers, verifies identity, creates exactly one organization on retry and enters onboarding. Invitations expire, can be revoked and cannot be replayed. |
| AC-02 | Agency and client actors attempting access to another tenant/project through UI, API, altered identifiers, search, URLs, storage, exports, jobs or AI receive no protected data and produce no unauthorized mutations. |
| AC-03 | Every permission in Section 5 is tested positively and negatively. Contributor cannot issue quotes, reviewer cannot approve scope/order/delivery, agency member cannot impersonate client approver, and revoked membership loses access immediately. One authorized client representative can hold both approval designations; audited delegation, replacement and revocation enforce current authority and preserve past decision evidence. |
| AC-04 | Manager publishes complete initial scope and designated approver accepts exact pending version. Approved terms become immutable and effective, prior versions and receipt remain retrievable. Draft or rejected scope creates no approved value. |
| AC-05 | Client sees published receipt, current scope, budget, exclusions and revision allowance; internal notes and agency-only assessments never appear. |
| AC-06 | Manager publishes asset submission linked to approved deliverable. Client sees version history, submits feedback and accepts or rejects current version. Old versions cannot receive effective decisions. Private uploads enforce the configurable 25 MB per-file MVP limit, tenant storage quotas and malware scanning before get/download or preview; larger artifacts can be submitted as external links. |
| AC-07 | Two included feedback items consolidated into one round consume one unit, a correction consumes zero, out-of-scope consumes zero. Exhausted allowance blocks another included round and authorized reversal restores one with audit evidence. |
| AC-08 | Agency creates a change request from feedback, classifies it manually or after AI advice, creates a versioned quote, and client reviews cost, new obligations, revised dates and expiry. Publishing alone changes no effective commitment. |
| AC-09 | Valid client acceptance applies exact signed delta, revised scope and timeline in one transaction. Sequential and concurrent duplicate clicks/retries create one decision, one scope version and one approved delta. Two independent pending orders can be accepted concurrently, producing sequential immutable versions preserving both deltas, dates and applicable commitments. A transaction failure leaves no partial updates. |
| AC-10 | Duplicate or overlapping conflicting amendments cannot be published or accepted. A newer base alone does not block an independent order whose exact terms remain valid. Stale incompatible, expired, withdrawn, rejected, superseded and unauthorized orders cannot be accepted. Simultaneous incompatible transitions produce one valid result and clear conflict feedback; revised terms require a new published version and approval. |
| AC-11 | After accepting a zero-value or negative order, the scope changes appropriately and approved value is correctly calculated. Historical accepted commitments and prior receipts persist. Totals cannot become negative. |
| AC-12 | The USD example in Section 9 reconciles exactly in project and report views. Approved versus pending quotes, invoice net/tax/gross, collection and balances are distinct. Different currencies are never silently added. |
| AC-13 | Authorized finance user records partial billing, partial receipts, credit/refund/reversal and duplicate external references. Allocation constraints, audit events, tax precision, over-invoice/overpayment flags and reports match the financial history. |
| AC-14 | AI suggests evidence-linked classification from only the authorized latest scope; unsupported citations, malicious embedded instructions and stale results are handled safely. No AI output mutates commercial state. Manual assessment works during provider failure. |
| AC-15 | Client and agency receive authorized notifications. Retry provider errors without duplicate in-app events, and failed email delivery leaves accepted decisions durable. Revoked actors cannot access deep-linked data. |
| AC-16 | Seat/project/storage/AI quotas enforce concurrent reservations and retries; client collaborators consume no paid agency seats, the 14-day free trial starts without a mandatory payment card, and configurable regional prices appear consistently at pricing and checkout. Subscription webhook replay, out-of-order events, grace period, downgrade and recovery produce consistent entitlements and protected history access. |
| AC-17 | Owner/Admin exports authorized records; approved snapshots, timestamps and decision metadata match the source. Export expires securely, respects role and contains no other tenant data. Termination provides advance deletion notifications and the 30-day export opportunity. Test scheduled deletion against documented operational and backup retention, lawful retention exceptions, restricted access and eventual release of expired holds. |
| AC-18 | Closure blocks unresolved required deliverables and pending commercial decisions. Completed/archived projects preserve approval and financial evidence; reopening follows permissions, quotas and audit rules. |
| AC-19 | Public pages, authentication, agency and client screens satisfy required loading, empty, success, conflict and error states, responsive behavior and keyboard review journey. |
| AC-20 | Restore drill meets agreed RPO/RTO, security review resolves critical/high launch-blocking issues, operational monitoring measures the 99.9% engineering availability target, and owners/admins cannot access privileged workflows without mandatory MFA. Mandatory legal and privacy reviews are completed and approved retention, pricing and support policies are available before launch. |

Exit criteria: Founder approves final launch policies, mandatory legal and privacy reviews are complete, all MVP acceptance criteria pass, production integration credentials/configuration are verified, operational ownership and incident escalation are assigned, security and backup validation are complete, and any deferred issue is explicitly accepted with documented impact. Future work is not a prerequisite for MVP release. Pilot targets are measured through the pilot and their achievement is not a pre-launch acceptance condition.

## 19. Assumptions and decisions requiring approval

### 19.1 Working assumptions

- The initial workflow targets fixed-fee engagements with measurable project commitments. Agencies retain responsibility for delivery, negotiation, tax treatment and external billing.
- Client approvals are explicit, authenticated, project-scoped decisions. Email directs users to the portal and does not itself approve work.
- A structured agreement and digital approval receipt are sufficient for the MVP product experience, subject to legal/commercial review.
- Each project uses a single currency, designated approvers with auditable authority (the same authorized representative may hold both scope/commercial and deliverable designations, with audited delegation and replacement), and may have multiple independent pending change orders with conflict checks and transactional application.
- Included revision rounds are allocated per deliverable; correction of existing acceptance criteria is not a consumed round. Additional zero-price work changes still require a client-approved order.
- Invoices and collections are entered manually for MVP. Agency subscription billing uses a separate hosted provider.
- The approved scope is the basis for review and commercial decisions; internal project metadata is editable under permissions and audit rules.
- English-first responsive web UI with configurable organization timezone and project currency; no native mobile app or multi-language launch requirement.

### 19.2 Approved founder decision register

All D-01 through D-16 decisions below are approved by the founder for the product baseline, including the refinements recorded in this approval. Approval of a policy or planning target does not establish external validation, select a technical provider or replace mandatory legal and privacy review.

| ID | Decision | Approved resolution | Outstanding validation or implementation |
|---|---|---|---|
| D-01 | Initial customer segment and geography | Small/mid-sized fixed-fee web, software and creative agencies in India and international markets | Customer discovery; confirm precise launch jurisdictions |
| D-02 | Launch roles and internal commercial authority | Section 5; project managers may publish quotes; Finance may publish quotes and record billing | Architecture and authorization testing |
| D-03 | Approver delegation and acceptance | Designated project approvers with auditable authority; same authorized representative may hold both designations; support audited delegation and replacement and authenticated decisions | Mandatory legal review of contractual acceptance standard |
| D-04 | Revision round classification and reversal | Per-deliverable consolidated rounds, agency corrections excluded, audited reversal | Customer workflow validation and implementation |
| D-05 | Scope amendment policy | Multiple independent pending orders with transactional conflict prevention, zero-value and signed adjustments with explicit approval | Transactional design and concurrency testing |
| D-06 | Financial model | Manual invoice/payment recording, single project currency, tax-exclusive approved value and signed corrections | Accounting validation and implementation |
| D-07 | Tax treatment, jurisdiction and rounding | Explicit net/tax/gross, no automated tax engine | Mandatory applicable legal/accounting review; finalize rounding and presentation |
| D-08 | AI access and data policy | Optional on-demand analysis with mandatory human oversight, agency-only visibility, approved provider/privacy controls | Provider selection, privacy review and quality evaluation |
| D-09 | Regional pricing, plan quotas and commercial terms | Provisional configurable international $19/$49/$99 and Indian ₹999/₹2,499/₹4,999 monthly prices; 14-day free trial without mandatory card, Growth trial limits, Section 16 quotas, no paid agency seats for clients | Pricing/unit economics validation and final regional commercial terms |
| D-10 | Subscription grace/restriction and retention | Seven-day payment grace, 30-day published decision/export transition, advance deletion notifications, 90-day operational deletion target, documented backup retention and authorized legal retention exceptions | Mandatory legal/privacy review and backup design |
| D-11 | Security and engineering reliability targets | Sections 13–14; mandatory MFA for owners/admins, 99.9% availability engineering target without contractual SLA commitment | Architecture/load validation and security review |
| D-12 | File upload/storage policy | Configurable 25 MB per-file MVP limit, private storage, malware scanning, storage quotas and external links for larger assets | Storage provider and operational validation |
| D-13 | Success criteria and pilot cohort | Section 17 unvalidated 90-day pilot targets | Determine cohort size and validate metrics during pilot |
| D-14 | Providers and deployment choices | Evaluate identity, billing, email, storage, AI and hosting during architecture planning using cost, security and reliability criteria | Architecture/provider selections remain open |
| D-15 | Project abandonment and post-acceptance corrections | Preserve historical records with explicit linked amendments and authorized decisions | Implementation and workflow validation |
| D-16 | Legal, privacy and commercial policies | Mandatory pre-launch legal and privacy review of terms, approval validity, data processing agreements and retention obligations | Complete and document reviews before launch |

### 19.3 Outstanding validation and planning gates

- **External and commercial validation:** customer interviews, precise launch jurisdictions, willingness to pay, regional pricing and unit economics, final billing terms, target cohort definition, usability and AI quality evaluation. Pilot metrics remain unvalidated targets.
- **Mandatory pre-launch legal and privacy review:** terms, electronic acceptance validity, applicable tax/accounting treatment, data processing agreements, subprocessors, privacy documentation, retention and backup obligations, deletion notices, exceptions and legal holds. Complete and document reviews before launch.
- **Architecture and technology decisions:** hosting, identity, payment, email, object storage and AI providers; tenant isolation implementation, transactional consistency, security and backup design, infrastructure capacity and engineering target validation. These choices are intentionally open for architecture planning.

Open research includes customer interviews on revision practices, current tool workflows and willingness to pay; mobile approval usability testing; AI assessment quality on consented/synthetic examples; and provider cost modeling covering file storage, email and inference. None are represented as completed research.

## 20. Approval and change control

The founder has approved the MVP product baseline and decisions D-01 through D-16, with the refinements recorded in Section 19. This PRD is approved for design and architecture planning. Outstanding validation, legal/privacy review and architecture decisions remain tracked in Section 19.3; general availability remains subject to Section 18 launch gates. Record future decisions, owner and date, update this document when requirements change, and retain prior document versions in the eventual project history. Subsequent design and engineering specifications must trace back to these requirements and raise any substantive trade-off affecting the approved scope, permissions, financial calculations or customer commitments for review.
