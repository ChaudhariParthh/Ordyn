# Ordyn MVP implementation roadmap

**v1.0 · Founder approved.** This tracker covers local development, controlled preview and commercial release. The approved [PRD](PRD.md) governs scope and acceptance, [DESIGN](DESIGN.md) governs all three interfaces, [ARCHITECTURE](ARCHITECTURE.md) governs deployment, [DATABASE](DATABASE.md) governs persistence and [API](API.md) governs contracts. Follow [AGENTS.md](AGENTS.md) throughout.

## Progress and approval

**Liquid Commitment visual checkpoint (T02, T04 and advance T06/T07 UI only).** The public home, regional pricing links, studio effects and static fallback use the existing brand. Illustrations at `/preview/{agency|client}/dashboard` and on the home page use isolated example data. The signed-in agency dashboard shares the presentation with the public model and reads only the selected membership’s permitted data. Empty states preserve the dashboard structure. Activity dates filter the timeline. Search covers visible project and order rows. Account, organization switching, logout and scoped client projects remain connected. Project creation and future modules remain unavailable. T04 is complete locally; T05 is in progress. T06/T07 still require their dependencies, shared catalog, full role testing, pagination, CRUD, legal and launch reviews.

| Track | Phases | Tasks | Completed | In progress | Pending | Blocked |
|---|---|---:|---:|---:|---:|---:|
| Local development and verification | P01–P08 | 17 | 4 | 1 | 12 | 0 |
| Controlled synthetic preview | P09 | 2 | 0 | 0 | 1 | 1 |
| Commercial validation and launch decision | P10 | 2 | 0 | 0 | 1 | 1 |
| Total | 10 | 21 | 4 | 1 | 14 | 2 |

Pending means queued, including tasks waiting for predecessors. In progress means authorized work has begun. Blocked means an explicit external gate prevents completion. Completed requires recorded evidence. Update the task, phase and counts together. A phase completes when every task passes and the founder accepts its exit evidence. Each task inherits its phase's founder checkpoint and external blockers, plus any gate in its row. Submit task evidence together at that checkpoint. Escalate an unresolved decision before dependent work.

**Budget across all tracks: $0.** Use existing authorized resources and hard-capped free allowances. A capacity, eligibility or reliability failure blocks the affected release. Purchases, automatic upgrades, payment details, provisioning and commercial deployment each require explicit founder authorization. Preview approval covers synthetic data only. A passing local test does not establish hosted compatibility.

**Visual verification.** Use the production build, typecheck, lint, Vitest and Playwright suites. The studio tests exercise navigation, motion, fallback, responsive capture and metadata. The authentication test captures signed-in dashboards only from isolated test records. Keep hardware performance, assistive technology and full WCAG 2.2 AA review open. Retain the original production artwork and commercial release gates.

## P01 · Local foundation — Completed

**Objective:** Establish a reproducible Windows development environment and shared visual language. **Depends on:** founder approval of this roadmap. **Checkpoint:** founder reviews the local build and visual samples against the three approved references. Original logo and favicon masters remain a production dependency.

| ID / status | Depends on | Implementation scope | Acceptance evidence and blockers |
|---|---|---|---|
| T01 · Completed | Roadmap approval | Initialize the pinned Next.js App Router/TypeScript modular monolith, one lockfile, environment validation, local PostgreSQL, mail sink and test adapters. Set up lint, type checking, Vitest, Playwright and bounded GitHub Actions. | From a clean Windows checkout, reproduce development and production builds and run one browser smoke test. Check secrets separation and commercial eligibility of local tooling. |
| T02 · Completed | T01 | Implement approved typography, tokens, themes, responsive shells, forms, tables, notices and decision states with Tailwind, shadcn/ui and Lucide. Use the installed UI/UX Pro Max guidance within DESIGN. | Review public, agency and client samples in light/dark/system modes at desktop and mobile widths with keyboard focus and long content. Track missing master assets explicitly for T20. |

**T02 evidence:** Approved brand and semantic tokens, locally served variable Geist Sans and Source Serif 4 (including true italic), spacing and responsive dimensions, light/dark/system persistence, keyboard focus and reduced-motion foundations are implemented. Font license notices are included. Shared shadcn-style Radix components cover buttons, fields, native select and checkbox, error summary, badges, cards, semantic table and mobile summary, notices, skeletons, accordion, dropdown, dialog, drawer and tooltip. The local root displays a labelled illustrative component preview across three surfaces. UI/UX Pro Max accessibility guidance was applied. Production build, lint, typecheck, four unit tests and six Chromium tests passed. Browser tests cover all three theme choices at 320, 375, 768, 1024 and 1440 CSS px, loaded fonts, preserved amounts, focus, keyboard overlay dismissal and restoration, form validation, forced colours and reduced motion. Six automated axe scans across light and dark sample pages at 320 and 1440 px and dialogs returned zero violations. Desktop and mobile samples were visually reviewed. Dependency audit returned zero known vulnerabilities. Production logo and favicon masters remain outstanding for T20, and full WCAG 2.2 AA and responsive conformance remain subject to T17/T20 testing. P01 awaits founder acceptance. Total expenditure $0.

**T01 evidence:** Local Next.js 16.5.3, React 19.3.1, TypeScript 5.9.3, Tailwind 4.3.5 and Node 24.18.0 are pinned. Manual shadcn/ui configuration, module directories, environment template, ignore rules and manual-only CI checks are present. Strict-peer lockfile resolution and clean npm ci succeeded with ESLint 10.17.0, the official Next plugin 16.5.3, TypeScript ESLint 8.79.0 and React Hooks 7.1.1. The direct-plugin configuration replaces the bundled preset because its import, React and JSX accessibility plugins have incompatible ESLint 10 peer ranges. Core Web Vitals, React Hooks and TypeScript checks are enabled. Full accessibility testing remains a release gate. Production build, lint, typecheck, Vitest (4 unit tests) and local integration checks (2 tests) passed. The previous initialization verified development and production browser smoke tests. PostgreSQL 18.7 and Mailpit 1.35.1 run locally, with loopback-only ports, UTC, a generated ignored local database credential and synthetic test data. Transaction rollback and actual SMTP capture passed. Test-only AI, billing and private storage fixtures are available. npm reported zero known vulnerabilities. Direct dependency licenses are MIT, MIT-0, ISC or Apache-2.0. Existing Docker Desktop is used under the free small-business eligibility assumption ([terms](https://docs.docker.com/subscription-billing/desktop-license)). Hosted runtime and CI execution remain unverified. Total expenditure $0.

The production Chromium smoke test also passed after the ESLint 10 lockfile update.

**Local setup:** Copy `.env.example` to `.env` on a fresh workspace and replace both password placeholders with the same randomly generated hexadecimal value. Start the existing eligible Docker Desktop installation and run `npm run local:up`. PostgreSQL is reachable at `127.0.0.1:55432`, SMTP at `127.0.0.1:51025` and the Mailpit inbox at `http://127.0.0.1:58025`. Run `npm run test:integration` with the services running. Use `npm run local:stop` to stop them while retaining the local database volume. The initial database account is for synthetic development checks. Restricted runtime and migration roles and application schemas belong to T03. Founder approval is required before T02.

## P02 · Persistence and identity — In progress

**Objective:** Establish trustworthy tenant, actor and transaction context before portal work. **Depends on:** P01. **Checkpoint:** founder reviews the isolation and identity test matrix and resolves API numerical policy proposals before those values are treated as release settings.

| ID / status | Depends on | Implementation scope | Acceptance evidence and blockers |
|---|---|---|---|
| T03 · Completed | T01 | Build reviewed Drizzle migrations for the DATABASE schema, pinned Better Auth tables, composite tenant/project keys, forced RLS, separate DB roles, immutable evidence, audit, idempotency, outbox and quota primitives. Bind tenant/actor context inside each interactive transaction. | Migrate fresh and prior test schemas, inspect constraints and query plans, reuse pooled connections across two tenants and force rollback. Test client-safe projections and direct write denial. Neon/Workers driver proof is due at T19. |
| T04 · Completed | T02, T03 | Implement Better Auth, verification/reset, sessions and revocation, owner/admin MFA, workspace switching, retry-safe onboarding and identity-bound invitations. Centralize server-side authorization, fresh-auth and durable abuse controls for actions and HTTP entry points. | Completed local authentication and invitation coverage, isolated migration replay, owner/admin MFA enforcement, cross-tenant/project denial, and manual live Google identity-linking confirmation. Hosted security, email, runtime, recovery, full business permission-matrix, legal/privacy and commercial validation remain T17–T20 gates or downstream product work. |

**T04 local evidence.** Better Auth 1.7.32 with Drizzle uses the restricted PostgreSQL identity role. Migrations 0009–0012 add local abuse counters, identity evidence, restricted workspace, onboarding and invitation commands, MFA checks and session invalidation on membership changes. Server-rendered dashboards query only the selected authorized workspace through its portal role. Illustrative screens remain isolated under `/preview`. Client invitations attach to existing assignments without creating subscriptions. Only verified, MFA-assured onboarding creates a Growth trial. Team and project administration remain downstream tasks.

**Local verification.** Production build, typecheck, lint, five unit tests, 19 integration tests and 11 Chromium tests passed. Integration tests verify all 13 journal migrations in order by timestamp and checksum and replay them in a fresh disposable local database. Authentication coverage exercises registration, Mailpit verification, reset and replay rejection, sign-in, TOTP enrollment, single-use recovery, logout, session revocation, stale proof, throttling, concurrent onboarding, 14-day terms, invalid/replayed invitations, cross-organization and unassigned-project denial. Google account linking was manually confirmed by the founder: mismatched identity rejected, matching verified identity linked, subsequent Google sign-in completed MFA and preserved organization access. Automated tests verify Google OAuth state/PKCE/callback initiation and cancellation, authenticated linking initiation, unauthenticated and stale-session rejection, and duplicate provider identity prevention. The founder approved API §2.4 limits and 10-minute freshness for local testing only. The loopback server treats local requests as a shared IP and uses independent identity buckets. Reassess trusted IP extraction, aggregate delivery, concurrent abuse and Workers limits before hosting. Total expenditure $0.

**T04 closure and remaining gates.** Live Google consent, explicit same-email linking, mismatch rejection, subsequent Google sign-in, MFA and preservation of existing organization access were confirmed manually by the founder. Implicit linking remains disabled. Local test consent language, loopback SMTP and local role loading are development-only. Retain production legal, mail, hosting, security and launch gates. No expenditure or external provisioning.

**T03 evidence:** Nine ordered SQL migrations applied through Drizzle ORM 0.45.4 on PostgreSQL 18.7, with all 62 specification tables matched to typed Drizzle models and 17 client/catalog projections. The SQL migrations own PostgreSQL-specific constraints, indexes, grants, forced RLS and triggers. Models are generated from ordered database catalog metadata with exact numeric strings, bigint and bytea mappings. Better Auth 1.7.32 core/TOTP fields were compared to its library schema, including verified, failed-verification count and lock expiry fields. Separate NOLOGIN privilege groups and local restricted logins are configured, with per-transaction actor/session/organization/project bindings. Tests reject absent/stale context, revoked scope, unverified administrator MFA, cross-tenant/project references, direct client base-table access and agency decision impersonation. Migration replay on a fresh temporary database, incremental upgrades, repeated setup and migration hash verification passed. Synthetic fixtures exercise immutable scope and decisions, signed financial allocations, decimal precision, concurrent quote publication/acceptance, duplicate intent, last revision allowance/reversal and scan-before-publication constraints. A local workerd 2026-04-15 test ran the Neon serverless WebSocket driver 1.2.2 with Drizzle through a loopback-only PostgreSQL proxy and verified a request-scoped read and rollback using restricted credentials. This verifies the local driver path. Hosting, Neon role/connection behavior and OpenNext integration remain T19 gates.

**Verification:** Production build, lint, typecheck, five unit tests, 18 integration tests and existing UI smoke passed. Dependency audit reported zero known vulnerabilities. Local development/test database credentials are separately generated and ignored. Run `npm run db:setup` with local services running, `npm run db:types` after a migration to regenerate the typed models, `npm run db:seed` for the isolated development fixture and `npm run test:integration` for the test database and runtime checks. Total expenditure $0.

**Remaining validation:** T05 owns transactional entitlement enforcement. T08–T16 own command interfaces and job processing, canonical content/hash and precondition validation, scanning, commercial approvals, financial service validation and billing reconciliation. Production backup/retention execution, complete security testing and hosted capacity/runtime proof remain mandatory. Preview and commercial launch remain gated. Founder approval is required before each new task.

## P03 · Entitlements, public site and agency workspace — In progress

**Objective:** Enforce access and quotas before enabling resource creation. **Depends on:** P02. **Checkpoint:** founder reviews public and agency journeys, role permissions and trial behavior with local adapters.

| ID / status | Depends on | Implementation scope | Acceptance evidence and blockers |
|---|---|---|---|
| T05 · In progress | T03, T04 | Implement shared regional catalog, 14-day cardless Growth trial on onboarding, atomic reservations, expiry/grace/downgrade restrictions and evidence-access exceptions. Build plan, usage and recovery views. | T05.1–T05.3 locally verified. Complete usage views and exit verification. Provider reconciliation follows at T15. |
| T06 · Pending | T02, T04, T05 | Deliver public home, features, solutions, pricing, legal entry points and working auth/trial paths per PRD screen inventory. Label illustrative demonstrations. | Browser-test navigation, regional pricing, sign-up and mobile keyboard paths. Review copy for unsupported claims. Final legal copy and pricing clearance depend on T20. |
| T07 · Pending | T04, T05 | Deliver agency dashboard shell, organization/account/team settings, client directory, project CRUD, assignments and project-specific approver designation, delegation, replacement and revocation. Use shared authorized filtering and pagination. | Test the PRD role matrix, assigned project lists, one representative holding both authorities, delegation expiry, immediate revocation and intact historical identity. Dashboard panels use authorized queries as features land. |

### T05 implementation breakdown — proposed, pending founder approval

Keep the existing roadmap ID T05. The following ordered work slices are checkpoints within T05, not new roadmap task IDs.

| Order | Scope and dependencies | Acceptance evidence |
|---|---|---|
| T05.1 · Catalog and entitlement service — Completed locally | Depends on T03/T04. Read-only shared regional catalog from `published_prices` and versioned plan tables. Add one typed server-side entitlement resolver for authenticated organization context and authoritative subscription term. | Match all six published plan/region entries and approved limits; preserve old terms; reject unpublished/retired or mismatched prices; clients receive only permitted summary; no provider calls or external configuration. |
| T05.2 · Atomic usage accounting — Completed locally | Depends on T05.1. Add transactional reservation, conversion, release, expiry and retry-safe idempotency for agency seats, active projects, retained bytes and successful AI assessments. Client collaborators reserve no agency seat. | Concurrent tests at each limit admit no excess; retries return the same result; failed work releases reservations; expiry does not delete evidence; AI remains disabled and counts only successful assessments in synthetic fixtures. |
| T05.3 · Trial lifecycle and access policy — Completed locally | Depends on T05.1–T05.2. Implement trial expiry, subscription status restrictions, grace and 30-day decision/export transition, legal evidence exceptions and recovery paths using database time. | Clock-derived policy, idempotent audited restriction, quota and direct write enforcement, scoped published-decision window, cancellation timing, owner/admin export eligibility and termination cutoff locally verified. |
| T05.4 · Plan and usage views | Depends on T05.1–T05.3. Connect authorized agency settings/account views to the catalog, current term and usage with accessible loading, error and empty states. | Owner/member/client permissions, provisional prices, regional values and quotas are correct; source data is tenant-authorized; zero usage and unavailable provider states render truthfully. |
| T05.5 · T05 exit verification | Depends on all prior slices. Add focused unit, isolated PostgreSQL concurrency and browser checks for entitlement boundaries and access exceptions. | Re-run retries/races across all four metrics, client seat exclusion, expiry, preserved evidence, tenant isolation and catalog agreement; record test results and T05 checkpoint evidence. |

**T05.1 first-task prerequisites:** approved T05 start; existing local PostgreSQL and dedicated `ordyn_test` database plus Mailpit are sufficient; no provider accounts, payment details, external email or service provisioning. Reuse `published_prices`, immutable `plan_versions`/`plan_prices`, `subscriptions`/`subscription_terms`, `usage_counters`/`usage_reservations`, migration 0009's transactional Growth trial creation, scoped Drizzle transactions and current UI tokens. Do not add schema or provider integration unless inspection proves an approved requirement cannot be implemented with the existing structures; report that blocker before expanding scope.

**T05.1 local progress (A/B verified).** Migration 0013 adds the approved public price metadata and scoped agency entitlement summary. The server resolver reads published INR/USD catalog entries and frozen subscription plan limits, validates trial and term dates against the database clock, preserves exact amounts and byte counts, and rejects missing, malformed or unsupported terms without granting new-work eligibility. Agency dashboard plan data uses the resolver. Authorized members receive limited usage information, clients consume no agency seats, owner billing records retain their existing access restrictions, and AI stays disabled. Focused tests passed (4 unit and 17 database integration), with lint and typecheck. Public pricing presentation, usage views, grace and decision-transition policy, provider reconciliation and hosted validation remain downstream.

**T05.2 local evidence.** Migration 0014 adds private organization-locked quota routines using existing counters and reservations, exact integer accounting, target-bound idempotency, finalization and authoritative recount. Onboarding initializes all four counters; agency invitation redemption converts the pending seat atomically and rolls back on quota rejection, while client invitations remain seat-free. Runtime roles cannot execute internal quota functions or bypass the gated identity commands. Pending resources and their typed reservations are handled in one transaction; retained uploads remain counted until verified deletion. Expired reservations and malformed or expired terms deny new consumption without deleting evidence. Focused integration and migration replay passed (24 tests), entitlement unit tests passed (4), authentication Chromium journey passed (1), and build, lint and typecheck passed. Domain commands for projects, team management, storage and optional AI will use the private primitives in their respective tasks; no AI provider is enabled. Lifecycle grace, transition and restricted-access policy are covered by T05.3 below. Hosted security, storage, recovery, billing and free-tier capacity gates remain open. Total expenditure $0.

**T05.3 local evidence.** Migrations 0015 and 0016 centralize the effective subscription policy on database time with existing terms/status fields. State covers trialing, active, seven-day grace, expired, cancelled, restricted, terminated and unavailable. Scheduled cancellation uses the period end, including delayed confirmation. Conflicting state fails closed. Owner/admin reconciliation persists effective restrictions once under the organization lock and appends immutable system audit evidence. Quota admission and existing agency write RLS share the policy. Authorized agency/client reads remain scoped while restricted, pre-restriction pending decisions are eligible only within 30 days and their own expiry, and confirmed termination preserves only the authorized owner/admin export opportunity for 30 days; legal retention does not extend interactive access. Owner billing eligibility remains distinct. Verified locally through 29 integration tests, one isolated migration replay (17 ordered migrations), five entitlement unit tests, lint, typecheck and production build. The authentication Chromium journey passed at migration 0015; the subsequent 0016 cancellation-deadline correction passed the focused integration and migration checks. Export execution and retention jobs remain T14, decision commands T10–T12, notification scheduling T08 and provider reconciliation T15. No records were deleted and no billing provider was activated. T05.4 awaits founder approval. Total expenditure $0.

## P04 · Jobs and private files — Pending

**Objective:** Provide durable delivery and safe assets for review workflows. **Depends on:** P03. **Checkpoint:** founder reviews retry/quarantine evidence and proposed upload, download and scanner expiry values. Hosted email and scanner capacity remain open.

| ID / status | Depends on | Implementation scope | Acceptance evidence and blockers |
|---|---|---|---|
| T08 · Pending | T03, T04, T07 | Implement bounded DB-backed jobs, leases, retry/backoff, scheduled execution, transactional outbox, delivery attempts, inbox and authenticated deep links. Connect invitations now and later domain events at their transaction boundaries. | Use a mail sink and deterministic clock to test deduplication, read status, lease expiry, retry exhaustion and revocation. Failed email must leave the initiating decision durable. Measure scheduler cost at T19. |
| T09 · Pending | T05, T07, T08 | Implement tenant-bound private uploads, byte reservations, quarantine, isolated ClamAV scanner protocol, clean-only signed access, version metadata and external links. Use private test storage locally. | Test configurable 25 MB boundary, quota races, scan failure, expired grants, revoked access and interrupted transfers. Validate proposed 15-minute upload, 2-minute download and 5-minute scanner lease locally and under hosted throughput at T19. |

## P05 · Scope, client decisions and revisions — Pending

**Objective:** Deliver the first complete agency-to-client approval journey. **Depends on:** P04. **Checkpoint:** founder reviews a signed-off scope, receipt, submission, revision and corrected allowance from both portals.

| ID / status | Depends on | Implementation scope | Acceptance evidence and blockers |
|---|---|---|---|
| T10 · Pending | T07, T08 | Build scope editor with stable deliverable IDs, exclusions, dates, baseline value and per-deliverable allowances. Publish frozen versions, compare, withdraw or supersede. Deliver assigned client dashboard, scope review, acceptance/rejection/request changes and receipt/history. | Retry acceptance of the exact version as current designated approver. Verify one effective baseline, immutable prior evidence and no value from draft/rejection. Check role-safe client budget and scope projections. |
| T11 · Pending | T09, T10 | Implement versioned submissions, notes, client/shared versus internal feedback, explicit deliverable decisions, grouped revision rounds, human classifications, corrections and audited reversal. | Exercise stale-version decisions, private-file history and internal-note exclusion. Group two items into one round, race the final allowance, test zero/unlimited, correction/out-of-scope zero consumption and authorized reversal. |

## P06 · Commercial changes and reconciliation — Pending

**Objective:** Convert agreed changes into auditable commitments and reconcile agency records. **Depends on:** P05. **Checkpoint:** founder reviews concurrent order outcomes, client commercial history and the reconciled PRD example.

| ID / status | Depends on | Implementation scope | Acceptance evidence and blockers |
|---|---|---|---|
| T12 · Pending | T10, T11 | Capture standalone/feedback change requests, manual assessment and versioned quotations. Show scope, signed price, tax, schedule and expiry. Support independent pending orders and explicit client decisions. Lock and revalidate amendment targets, then atomically append decision, scope, commitments, audit and outbox. | Run simultaneous independent, overlapping and duplicate approvals, stale terms, expiry and injected rollback. Independent deltas survive on sequential snapshots, unchanged terms remain eligible and incompatible changes require republication. Verify zero/negative orders and nonnegative project value. |
| T13 · Pending | T12 | Implement manual invoice, credit, receipt, allocation, refund and reversal services, exact currency/tax arithmetic, project and organization reports, CSV, client-safe summary and dashboard panels. Add closure/archive/reopen checks. | Reconcile PRD §9 across ledger, reports and CSV. Exercise partial and excess balances, duplicate references and currency separation. Pending quotations stay distinct from confirmed value or loss. Closure blocks unresolved work and preserves evidence after archive. Regional accounting review remains due at T20. |

## P07 · Evidence, subscriptions and optional AI — Pending

**Objective:** Complete remaining lifecycle and integration paths using local fixtures. **Depends on:** P06. **Checkpoint:** founder reviews export/hold access, simulated billing recovery and the manual assessment path. Live provider activation requires separate validation.

| ID / status | Depends on | Implementation scope | Acceptance evidence and blockers |
|---|---|---|---|
| T14 · Pending | T08, T09, T13 | Implement restricted audit history, project evidence and tenant exports, expiry, termination notices, holds, deletion and backup tombstones. | Compare export content with immutable source snapshots. Test cross-tenant refusal, expiring access, 30-day export window, 90-day operational deletion and backup expiry within 90 days after deletion, including holds, release and restore replay. |
| T15 · Pending | T05, T08 | Implement owner-only subscription checkout and management through a provider interface. Use a test adapter for successful and failed payments, signed webhook ingestion, durable payment attempts and provider references, replay protection, ordered reconciliation, and transactional subscription and entitlement updates with immutable billing events. Support trial conversion, verified upgrades, next-renewal downgrades, cancellation and failed-payment grace. Agency quotations, invoices and manually recorded payments stay in the independent project financial ledger. | Test checkout price agreement, invalid signatures, duplicate and out-of-order callbacks, failed payments, grace, trial conversion, upgrades, downgrades, cancellation and recovery. Client-supplied payment status never grants entitlements. Use local test fixtures. Razorpay stays behind the interface with production checkout disabled. Merchant eligibility, INR/USD recurring mandates, fees, settlement and actual webhook signature/reconciliation validation remain T20 launch gates. |
| T16 · Pending | T05, T11, T12 | Implement a disabled-by-default, on-demand AI adapter with tenant-scoped inputs, citations, uncertainty, provenance, success-only metering and mandatory human determination. | With fixtures test stale/unsupported evidence, embedded instructions, quota exhaustion and outage. Verify manual assessment and zero AI authority to approve or charge. External enablement requires founder approval and privacy/hard-cost validation. |

## P08 · Local release verification — Pending

**Objective:** Establish the evidence needed to request a hosted preview. **Depends on:** P07. **Checkpoint:** founder accepts local evidence and explicitly authorizes any preview provisioning. Local verification cannot clear commercial gates.

| ID / status | Depends on | Implementation scope | Acceptance evidence and blockers |
|---|---|---|---|
| T17 · Pending | T06, T07, T08, T09, T10, T11, T12, T13, T14, T15, T16 | Run Vitest integration and Playwright journeys against the PRD screen/role inventory. Cover unauthorized entry points, isolation, concurrency, logs/secrets, quota exhaustion and recovery. Review all themes, states, financial labels and critical mobile actions against DESIGN. Rehearse migration, rollback and encrypted DB/object restore locally. | Record positive/negative tests by role, FR and AC. Include cross-tenant URLs/search/jobs/AI/export, keyboard-only approval, screen reader, focus/contrast, responsive tables and actual versus illustrative data. Record defects and retests. Hosted capacity, accessibility sign-off and recovery remain T19/T20 gates. |

## P09 · Controlled preview — Blocked

**Objective:** Measure compatibility on the approved free stack using synthetic test organizations. **Depends on:** P08. **Checkpoint:** founder approves the specific resources and isolation plan before deployment, then reviews measured results before extending preview access.

| ID / status | Depends on | Implementation scope | Acceptance evidence and blockers |
|---|---|---|---|
| T18 · Pending | T17 | Prepare a provider eligibility, free-limit and rollback checklist, synthetic fixture set, isolated secrets/roles, allowed recipients, capacity stops and redacted monitoring. | Document cardless eligibility, no automatic spend, provider subdomain, at most three test organizations, trusted scanner/backup host and independent storage. Record unavailable services and affected test paths before requesting approval. |
| T19 · Blocked | T18, explicit founder provisioning/deployment approval | Validate OpenNext on Workers Free, Better Auth/MFA, pooled Neon/Drizzle transactions, Cron/DB leases, private Supabase storage only, scanning, mail and encrypted recovery. Deploy only to the approved preview boundary. | Capture runtime CPU/memory, compute, storage, egress, job age and email throughput. Exercise rollback, capacity guards, revoked file access and fail-closed scanner outage. Test database 70% warning/85% critical and earlier architecture guards. Record unsupported paths and real timings. Blocked on authorization and provider eligibility. |

## P10 · Commercial validation and release — Blocked

**Objective:** Decide whether every approved production requirement can operate safely at $0. **Depends on:** P09. **Checkpoint:** founder reviews the gate register and records an explicit go/hold decision before any commercial deployment or customer intake.

| ID / status | Depends on | Implementation scope | Acceptance evidence and blockers |
|---|---|---|---|
| T20 · Pending | T19 | Assemble production evidence for security, capacity, scanner availability, authenticated email, recurring billing, independent recovery, accessibility, original brand masters, legal/privacy and accounting. Validate published entitlements against aggregate free allowances. | Test 100 concurrent users across 25 tenants in a separately authorized representative exercise, within budget. Measure PRD P95 and 99.9% engineering availability monitoring. Restore encrypted DB and clean objects with manifests, replay controls and independent keys to RPO ≤1 h/RTO ≤4 h. Resolve high/critical findings. Obtain regional merchant, sender/domain, retention, pricing, support and WCAG 2.2 AA sign-offs. Record each failed or unmeasurable gate as open. |
| T21 · Blocked | T20, explicit founder commercial authorization | Review evidence, rollback owner, alerts, recovery runbook and free-tier headroom. Record the release decision and authorized scope. | Commercial launch requires passing all mandatory gates and founder sign-off. Hold at synthetic preview if security, reliability, provider restrictions or approved capacity cannot be reconciled at $0. Optional AI may stay disabled. |

## Requirement coverage

Primary implementation owners below inherit the full normative requirement from PRD §§6 and 18. T17 runs the integrated local checks. T19 and T20 own hosted and commercial evidence respectively.

| Functional requirement | Tasks | Acceptance criterion | Tasks |
|---|---|---|---|
| FR-01 Public pages | T06 | AC-01 Onboarding and invitations | T04 |
| FR-02 Identity and switching | T04 | AC-02 Cross-boundary denial | T03, T17 |
| FR-03 Organization, membership and authority | T04, T07 | AC-03 Role matrix and delegation | T04, T07, T17 |
| FR-04 Client directory and access | T07 | AC-04 Frozen baseline acceptance | T10 |
| FR-05 Project setup and dashboard | T07, T10 | AC-05 Client scope visibility | T10, T11 |
| FR-06 Structured scope | T10 | AC-06 Submission review and safe assets | T09, T11 |
| FR-07 Published versions and decisions | T10 | AC-07 Revision accounting | T11 |
| FR-08 Submissions and assets | T09, T11 | AC-08 Feedback to quote | T12, T16 |
| FR-09 Feedback and decisions | T11 | AC-09 Atomic concurrent acceptance | T12 |
| FR-10 Revision limits and corrections | T11 | AC-10 Conflicts and stale decisions | T12 |
| FR-11 Change intake | T12 | AC-11 Zero/negative amendments | T12, T13 |
| FR-12 Versioned quotations | T12 | AC-12 Currency/report reconciliation | T13 |
| FR-13 Independent orders | T12 | AC-13 Financial adjustments | T13 |
| FR-14 Manual financial events | T13 | AC-14 AI oversight and failure | T16 |
| FR-15 Reporting and CSV | T13 | AC-15 Delivery and authorized links | T08, T19 |
| FR-16 Inbox and delivery | T08, T15 | AC-16 Quotas, trial and billing | T05, T06, T15 |
| FR-17 Settings, usage and billing | T04, T05, T07, T15 | AC-17 Export, holds and deletion | T14, T20 |
| FR-18 Client workspace | T10, T11, T12, T13 | AC-18 Closure and reopening | T13 |
| FR-19 AI assistance | T16 | AC-19 Responsive accessible states | T02, T17 |
| FR-20 Scoped listing and filters | T07, T08, T11, T12, T13 | AC-20 Security, recovery and launch | T04, T17, T19, T20, T21 |
| FR-21 Evidence and retention | T14 | | |
| FR-22 Archive and reopen | T13 | | |
| FR-23 Entitlements and quotas | T05, T09, T15, T16 | | |
| FR-24 Audited transitions | T03, T07, T10, T11, T12, T13, T14, T15, T16 | | |
