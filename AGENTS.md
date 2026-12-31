# Ordyn — Project instructions

## Authoritative specifications

- [PRD.md](PRD.md) defines product requirements, roles, business rules and launch gates.
- [DESIGN.md](DESIGN.md) defines visual identity, reference precedence, components and accessibility.
- [ARCHITECTURE.md](ARCHITECTURE.md) defines the approved stack, deployment constraints and operational safeguards.
- [DATABASE.md](DATABASE.md) defines schema, tenant isolation, transactions, financial integrity and retention.
- [API.md](API.md) defines service, server-action and HTTP contracts.

Use these specifications and their recorded approvals. Flag conflicts, unresolved decisions and deviations for founder approval before dependent work. Preserve every outstanding validation gate. Commercial production remains blocked pending successful validation and founder authorization.

## Budget

- Strict $0 development and infrastructure budget. Use approved free allowances and existing resources.
- Obtain explicit founder approval before any purchase, paid service, automatic upgrade or financial commitment. Avoid promotional-credit dependencies and unexpected overage charges.
- Enforce capacity guards and report blockers when free-tier limits threaten approved functionality, security or recovery requirements.

## Scope and efficiency

- Reuse existing context, inspect only relevant files and make minimal targeted changes. Preserve unrelated content and existing behavior.
- Follow the workspace RTK command guidance. Run relevant checks only, verify results and report findings and blockers concisely.
- Complete the assigned task. Obtain approval before expanding scope, changing an approved specification or making destructive changes.
- Avoid repeated analysis, redundant summaries, unnecessary dependencies, generated artifacts and unrelated modifications.

## Engineering

- Follow the approved Next.js modular monolith, TypeScript and documented free-tier stack. Keep Neon PostgreSQL authoritative and private file storage separate. AI stays disabled by default.
- Prefer simple, maintainable, typed modules and shared domain services. Avoid duplicated business logic and speculative infrastructure.
- Test relevant behavior, edge cases and regressions. Report unverified compatibility and failed checks accurately. Never fabricate implementation, verification or performance results.

## Security and data integrity

- Enforce server-side authorization, mandatory administrator/owner MFA, tenant isolation and project-scoped access on every protected operation.
- Validate inputs, protect secrets and private files, enforce scan-before-access, quotas and scoped signed access. Keep sensitive information out of logs and client responses.
- Preserve immutable approved versions, decision evidence and audit history. Use atomic transactions, concurrency guards and idempotency where specified. Apply exact monetary arithmetic and signed financial corrections.
- Fail securely, surface truthful state and resolve errors through authorized paths. Security controls and required historical records must survive capacity pressure and recovery.

## Design

- All future UI must reuse DESIGN.md’s Ordyn tokens and components and follow the approved workspace, landing page and Commitment Mark references. Verify changes at desktop and mobile widths.
- Use the installed UI/UX Pro Max skill when relevant to design or interface implementation, with approved references taking precedence.
- Maintain accessible, responsive and consistent light/dark/system themes. Use authorized actual application data and explicitly labelled illustrative marketing data. Exclude generic AI-generated aesthetics, fabricated metrics, testimonials and misleading financial or loading states.
- Follow the Liquid Commitment references in DESIGN.md. Reuse the shared shell and HTML dashboard with isolated illustrative data for marketing. Keep cinematic effects off operational screens.
- Keep keyboard focus visible, express urgency in words, prevent button wrap and page overflow at 320 px, and use legible weights, slashed zeros for identifiers, mobile svh and hanging quotes where appropriate. Limit rules, ease related hues, tint shadows, extend highlights deliberately and fade layered groups together.
- Measure motion on device. Target 60 fps, simplify below 24 fps, pause offscreen and on hidden tabs, respect reduced motion and provide a static fallback. Dispose of render resources and verify responsive behavior in Playwright.
- Use native thin theme-aware scrollbars, an accessible compact sun/moon switch on the landing page and authorized workspaces, and restrained eased indicators for existing navigation and filters. Preserve the Editorial Wordmark Marquee as audience typography with pause controls and reduced-motion text. Verify metadata, and enable indexing only for the approved public HTTPS origin.

## Delivery and approval

- Implement only within the assigned scope and approved development/controlled-preview constraints. Provisioning infrastructure and commercial deployment require explicit founder approval.
- Retain security, tenant isolation, concurrency, runtime, free-tier capacity, malware scanning, email, billing, backup/recovery, legal/privacy and accessibility validation gates.
- Before reporting completion, check the requested deliverables. State results, outstanding validation and concrete blockers briefly. Stop for approval when required by the task or before scope expansion.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
