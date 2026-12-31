# Ordyn design and user experience

**Liquid Commitment · Implementation direction · Product baseline PRD.md v1.1**

On a review screen a reader should be able to identify the project, version, proposed change, decision-maker and commercial consequence before acting. The public site demonstrates this workflow. The agency workspace supports comparison across projects. The client workspace brings one decision into focus.

## Visual reference map

Follow the Liquid Commitment attachments by subject. Existing Commitment Mark, wordmark and icon assets supersede the public reference logo. Use Image 2 for the dashboard in Image 1.

| Brief reference | Attachment | Governs |
|---|---|---|
| 01 · Homepage | Image 1 | Warm studio, oversized sans typography, platinum ribbon, workflow, portals, pricing, FAQ, closing invitation and footer |
| Identity | Original Commitment Mark board and current files | Wordmark proportions, reversed and positive lockups, favicon variants and five brand colours |
| 02 · Dashboard | Image 2 | Obsidian sidebar, workspace selector, top search, KPIs, two operational tables, Pending quotations and activity timeline |

PRD permissions, business rules and entitlements take precedence over illustrative screenshot content. Brand colours apply across all surfaces. Public and agency composition follow their respective images. Client screens inherit the same controls with a narrower reading layout. UI/UX Pro Max supplied guidance on keyboard access, contrast, focus and reduced motion. Its suggested OLED palette, glow and sales-led composition fall outside this direction.

## Identity and themes

Use original master artwork at its natural aspect ratio. Retain the metallic twist, negative space and mark-to-wordmark spacing. Select the supplied positive or reversed lockup for the surface. Keep half a mark width clear around each lockup. Target 116–140 px lockup width in headers, 24–32 px standalone marks, and dedicated favicon masters at 16 and 32 px. Give linked logos one accessible name, “Ordyn”. Obtain the original vector and favicon files before production export. The identity screenshot guides appearance only.

| Brand primitive | Value | Use |
|---|---|---|
| Obsidian Black | #0B0D10 | Headlines, navigation, primary app action |
| Platinum Silver | #C9CCD4 | Dividers, reversed supporting text |
| Titanium Gray | #8A9199 | Icon details and dark control edges |
| Porcelain White | #F7F8FA | Canvas and reversed text |
| Amber Accent | #C2410C | Emphasis on “counts.” and public actions, adjusted for contrast. |

| Semantic token | Light | Dark |
|---|---|---|
| Canvas / surface | #F7F8FA / #FFFFFF | #0B0D10 / #171A1F |
| Text / secondary text | #0B0D10 / #505761 | #F7F8FA / #C9CCD4 |
| Divider / essential control outline | #DADDE2 / #737982 | #383D45 / #8A9199 |
| App primary fill / label | #0B0D10 / #FFFFFF | #F7F8FA / #0B0D10 |
| Public primary fill / label | #C2410C / #FFFFFF | #FFB48E / #0B0D10 |
| Focus ring | #96340B | #FFB48E |
| Approved, text / tint | #176338 / #E8F5EC | #9DE2AF / #163423 |
| Pending, text / tint | #714600 / #FFF1CE | #F6D486 / #382B14 |
| Rejected or error, text / tint | #9C2628 / #FDEBEC | #FFB4B1 / #402022 |
| In review or information, text / tint | #294D81 / #EAF1FD | #AECFFF / #202F47 |
| Archived or neutral, text / tint | #444B54 / #EBEDF0 | #D1D6DC / #30343B |

New sessions without a saved preference follow the system theme before first paint. Remember explicit Light or Dark choices and honor an existing saved System preference. The Atelier Pull Cord switches the resolved theme only in public landing navigation. Use a stationary champagne-metal mount, fine cord and weighted pendant. Authenticated agency/client workspaces and account settings use the compact sun/moon button with its existing icon transition. Both controls share the same persisted theme provider. A downward pull of 36 px activates once on release, while click, tap, Enter and Space provide equivalent access. Retract with a damped spring and stop rendering at rest. Provide a 44 px interaction target, tooltip, accessible action name and visible focus. Reduced motion settles immediately. Change text and its surface together for contrast, with 520 ms decorative ambient feedback on the landing page. Authentication, onboarding and public preview screens inherit the preference without a theme control. Switch charts, native controls, logo variants and overlays together. Keep agency navigation dark. Reserve green for approvals and success. Exclude glass panels, glowing borders and decorative card grids.

## Typography and dimensions

Use self-hosted Switzer variable for marketing headings and Geist Sans for body, controls and product data. Preserve the wordmark. Use tabular lining figures for comparable amounts and slashed zero for technical identifiers. Reading measure is 68–74 characters. Keep the Switzer licence with the webfont and restrict use to permitted embedding.

| Role | Size / line height in px | Weight |
|---|---|---|
| Hero | Three lines at 5.6% of studio width, fluid on phones up to 76 px. Upright amber final line at 108% | 775 |
| Public section heading | Scale to hierarchy, 28–44 px at common widths | 710 |
| App page / panel title | 30/36 and 20/26 | 650 and 600 |
| KPI | 30/36 or 24/30 compact | 650 |
| Body / input | 16/24 | 400 |
| Nav / table / button | 14/20 | 500 / 400 / 600 |
| Caption / badge | 12/16 | 500 |

Use sentence case and spacing steps of 4, 8, 12, 16, 24, 32, 48, 64 and 96 px. Public studio max 1900 px with 5.6% side gutters. App main max 1600 px, forms 680 px, reading documents 820 px. Control radius 6 px, panels 8 px, rules 1 px. Reserve shadows for overlays and the public preview.

| Width | Adaptation |
|---|---|
| ≥1280 px | 248 px sidebar, 64 px top bar, 32 px insets. Four KPIs, 72/28 main/aside split. Review pages may use 280 px decision aside. |
| 1024–1279 px | 208 px sidebar or 64 px collapsed rail, 24 px insets. Move aside below tables before headings collide. |
| 768–1023 px | Eight public columns, navigation drawer, two KPI columns, stacked dashboard sections and inline decision summary. |
| <768 px | Four-column grid, 16 px insets, single-column reading order, expandable search and stacked plan comparison. At 320 px allow single-column KPIs. Reserve space for sticky decision controls so content and focus remain visible. |

## Components and states

| Component | Behavior |
|---|---|
| Actions | One primary per decision area. Secondary outlined, tertiary text, destructive explicitly named. Controls normally 40 px high desktop and 44 px on touch. Use 16–20 px outline icons with accessible names for icon-only buttons. |
| Interaction states | Hover strengthens fill or underline. Pressed uses a stronger solid fill. Selected navigation adds a marker and current-page semantics. Focus uses a 2 px ring with 2 px offset and contrasting backing when needed. Explain unavailable actions beside controls. Omit unauthorized actions. |
| Table | Semantic headers, descriptive caption, sortable header buttons announcing direction, right-aligned amounts and 44 px minimum desktop rows. Allow wrapped names. Keep selection only for supported actions. Mobile summary rows show identifier, amount, status and detail link. Complex comparisons may scroll in a named keyboard-accessible region. |
| Forms | Persistent labels, explicit units, required cues, inline errors and linked error summary. Preserve input on failure. Identify timezone at expiry. Distinguish private notes from shared comments before submission. |
| Dropdown / tooltip | Native select for simple choices, searchable listbox for long lists. Arrows navigate, Enter selects, Escape closes and restores focus. Tooltips open on hover/focus and dismiss with Escape. Essential instructions remain visible. |
| Modal / drawer | Visible title, project/version, consequence and explicit action verb. Contain focus, support cancel/Escape before commitment, restore focus to trigger or result. Use full-width sheet on small screens. |
| Search / filter | Ctrl/Cmd+K and labelled button open tenant-scoped search. Show project and result type. Display active filters and reset action. Workspace switch clears scoped results. |
| Timeline / diff | Show event, actor, timestamp, target and version. Label additions/removals in text. Side-by-side version comparison stacks on mobile. Receipts persist after confirmation. |
| Scroll / motion | Use thin, neutral, theme-aware native scrollbars with rounded thumbs where supported, keeping forced colours, native scrolling and keyboard access. Use approximately 180–250 ms eased feedback and sliding indicators for existing filters and navigation. Transition changed filter content with opacity and 4–8 px translation, retaining state, focus and routing. Reduced motion removes nonessential transitions, shimmer and animated charts. |

Use stable skeletons and one accessible loading announcement. First-use emptiness offers a permitted next action. Filtered emptiness offers reset. Distinguish zero from unavailable. Confirm ordinary saves inline and approvals with durable receipts. During submission retain button label and prevent duplicate activation. Retry transient failures with input intact. For stale versions link to the current terms. Remove protected content on access loss. Show upload/scan, email and export progress independently of committed decisions.

## Public website

| Homepage sequence | Composition and action |
|---|---|
| Header | Approved lockup, Product and Solutions menus, Pricing, Sign in and amber Get started. Retain mobile access. |
| Hero / dashboard demonstration | “Every / commitment / counts.” above supporting copy, Get started and Explore product. Wrap the shared HTML dashboard in twisted brushed platinum with soft amber reflections. Caption it “Illustrative data”. Stack beneath the copy on phones. |
| From scope to revenue, in control. | Introduce Scope Agreement, Client Approval, Change Order and Revenue Overview panels in order on Obsidian. Stack vertically on mobile. |
| Two focused portals. One aligned workflow. | Pair the agency dashboard with a client workspace focused on assigned reviews. Link to isolated portal previews. |
| Regional pricing | Visible region selector and billing currency. Align three plan columns by entitlement. Each offers the free trial. Show full comparison link. |
| FAQ | Keyboard-operable accordion with expanded state covering the product, audience, trial and plan changes. |
| Final CTA and footer | “Turn clear commitments into consistent revenue.” over flowing copper light, Get started and Explore product, then a compact branded footer with navigation, account, legal and appearance controls. |

Regional pricing and checkout share one versioned configuration. Provisional monthly prices in Starter/Growth/Scale order are USD 19/49/99 or INR 999/2,499/4,999. Paid agency seats 3/10/25, active projects 10/50/200, storage 10/50/200 GB, monthly AI analyses 50/250/1,000. Client collaborators are included. Core workflows, reports and authorized exports span all plans. Trial uses Growth limits. Avoid popularity claims or future features in plan comparisons.

| Other public / auth screen | Specification |
|---|---|
| Features | Anchored workflow sections pair real product capabilities with illustrative product excerpts. |
| Solutions overview / six detail pages | Directory links to web, software, marketing, creative/branding, consultancy and video. Each detail shows one relevant deliverable, revision boundary and change approval example. |
| Pricing | Expand the comparison with quota definitions, region and trial terms. Preserve plan selection through signup. |
| Terms / privacy | Reading column, effective date, section anchors, approved text and contact. |
| Signup / login | Focused single-column form. Distinguish agency registration and external invitations. Support accessible MFA, password managers, paste and recovery. |
| Verify/resend / forgot/reset password | Single task with state-specific confirmation, expiry recovery and safe account-existence messaging. |
| Invitation / workspace selection | Show intended agency, project, role and identity before accept. List authorized memberships and distinct portal labels. |
| Denied / missing / service error | Safe recovery navigation and retry where applicable. Suppress sensitive identifiers. |

## Agency workspace

Use a 248 px persistent Obsidian sidebar and 64 px top bar on desktop. Place the workspace selector beneath the sidebar lockup. Group delivery and commercial destinations above Team and Settings. Scope Agreements and Approvals open permission-scoped work lists. Plan usage sits at the foot for eligible roles. Top bar holds search, notifications and account menu. Each page header gives context and one principal action. Use Ctrl/Cmd+K for search. Keep future actions visibly unavailable. Preserve the full KPI and table structure at zero with truthful empty states. Distinguish unavailable financial data from zero. Label the date range by the activity it filters.

**Dashboard.** Four KPIs show active projects, pending decisions, open change orders and approved project value. Show only authorized metrics. Compare equivalent periods and disclose the baseline. Projects table precedes change orders. Show project, client, approved value, accepted/required deliverables, decision and lifecycle status. Quote rows show ID, project, description, signed amount, state and publication date. Right column retains the compact financial visualization above activity. Rename the reference’s “Revenue at Risk” panel **Pending quotations**. List live signed amounts per project and currency. A ring may show each project’s share of live positive quotations in the selected currency with its denominator and equivalent text table. List reductions separately. At zero denominator show amounts alone. Pending quotations represent decisions outstanding, never booked losses or protected cash.

| Agency screen | Layout and primary interaction |
|---|---|
| Onboarding | Short organization, team, client and project steps with trial context and resume state. |
| Clients / client detail and edit | Searchable directory leads to business metadata, contacts, invitations and authorized projects. Show scope before inviting. |
| Projects / create / settings | Filterable table leads to project. Group form by client, manager, currency, dates and assignments. Distinguish planned and agreed dates. Show commercial and deliverable approvers separately. |
| Project overview | Header and project tabs above effective agreement, next reviews, deliverables and authorized financial summary. Closure explains unresolved obligations. |
| Scope detail / editor / preview | Readable agreement with inclusions, exclusions, criteria, dates, price and allowances. Draft editor mirrors published sequence. Preview identifies version and recipient before publication. |
| Scope history / version | Version index beside immutable snapshot. Link predecessor, dated decision and receipt. Stack comparisons on mobile. |
| Deliverables / detail | List obligations, review status and allowance remaining. Detail leads with criteria and version picker above assets and shared feedback. Separate internal notes. |
| Submission create / preview | Choose deliverable, upload privately or link asset, add notes and preview before publication. Show configurable 25 MB default limit, quota, scan and retry states. |
| Revision management | Group items by submission and round. Classify included work, correction, out-of-scope or clarification. Preview remaining rounds before human confirmation. Exhaustion leads to quote or clarification. |
| Approval activity | Filter scope, submission and quote decisions. Show object, state, current approver, timestamp and receipt. |
| Change request list / create / detail | Record origin, linked deliverable and request. Detail shows scope evidence and human disposition. Optional private AI assessment shows citations, uncertainty and stale results. |
| Change order list / editor / preview | Show independent pending orders and history. Editor itemizes signed delta, taxes, commitments, dates, allowances and expiry. Surface conflicting commitments before publication. |
| Change order detail / history | Show frozen quote version, base agreement, linked requests, outcome and resulting scope. Conflict leads to revised version and new approval. Preserve independent orders. |
| Project financials | Reconciliation above event ledger. Separate pending quote, approved net, invoiced net/tax/gross, collected gross, uninvoiced approved net and outstanding gross. |
| Financial event entry / correction | Authorized Owner/Finance records external invoice, receipt, credit, refund or reversal. Collect reference, date, allocations and amounts. Preview balance effect. Corrections link original entry and reason. |
| Revenue reports | Client/project/date/currency filters above totals and reconciliation table. Distinguish as-of balances from period flows. Export includes filter context, currency and basis. |
| Notifications | Dated unread queue with read controls. Deep links resolve current access and version. |
| Team / invitations | Member, role, assignments and state table. Show seat effects and approval authority before invite, reassignment or revocation. |
| Organization settings | Identity, timezone, defaults and ownership sections. Explain privileged changes and require applicable reauthentication. |
| Subscription / usage | Plan, period and labelled quota meters, trial/grace/restriction notices, export deadlines and owner billing controls. Identify subscription invoices distinctly. |
| Audit / export | Filter actor, time, target and action. Detail shows immutable event. Export presents scope, progress, expiry and authorized download. |
| Account / security | Profile, appearance, password, sessions, MFA and notification preferences. Mandatory MFA for owners/admins. |

## Client workspace

Compact header with Ordyn, assigned project selector, notifications and profile. Lead navigation with Projects and pending Reviews. Project destinations are Overview, Scope, Deliverables, Changes and History. On mobile move secondary destinations into a named menu. In a review, keep the exact version and commercial consequence adjacent to the primary decision. Show feedback actions for reviewers and decision actions for the designated approver of that decision type. Revalidate delegation on submission.

| Client screen | Layout and primary interaction |
|---|---|
| Dashboard | “Awaiting your review” with project, object, version and expiry; follow with assigned projects and recent decisions. |
| Assigned projects / overview | Filter assigned records. Overview gives contacts, effective scope, dates, shared value and next action. |
| Scope review / version | Read frozen terms and changes. Show budget, exclusions and revision limits before approve, reject or request changes. Persist receipt. |
| Deliverables / review | List current submission and status. Detail shows criteria, accessible assets, version, shared feedback and rounds remaining. Distinguish commenting, requesting revisions and accepting. |
| Change requests / new / detail | Capture request and deliverable. Show shared disposition and link to published quote when available. |
| Change orders / detail | Show published terms, signed delta, tax, schedule, allowances and expiry. Confirm “Approve change order” with version and explicit authorization. Collect rejection reason. Stale or expired decisions show authoritative status. |
| Project / approval history | Date-ordered shared decisions with actor, terms, version and receipt. Preserve access after completion within permissions and retention policy. |
| Notifications / account | Assigned review links and personal read status. Account provides profile, security, appearance and preferences. |

Client payloads, search, notifications, exports and downloads exclude agency notes, AI assessments, cross-client metrics, team administration, subscriptions and internal reporting. A workspace switch reloads authorized data. Lost project access returns safe navigation.

## Implementation patterns

- Use the local lockups in `public/brand` through Logo. The SVGs are reconstructions of the supplied artwork. Confirm the geometry and wordmark against original masters or obtain explicit replacement approval before production. Use the dark lockup on Obsidian even in Light mode. The browser uses scheme-specific SVGs, ICO fallback, Apple and manifest icons.
- Use warm ivory (#FAF6EF), amber and copper lighting on public pages. Keep Geist, tabular amounts and text-labelled states in workspaces. Restrict the ring to positive pending quotes within one currency. Include signed amounts and shares in text.
- Reuse the workspace bar, portal-specific navigation, page header, compact panel, record table, grouped fields, review facts, Radix menus, dialogs and the compact sun/moon control. Collapse tables into labelled rows when their panel is too narrow. Preserve navigation and keyboard focus on mobile. Connect available actions to authorized functionality and mark unavailable actions clearly.
- `/preview/agency/dashboard` and `/preview/client/dashboard` are public illustrations. Keep their fixtures isolated from real routes. Use authorized server projections for every live screen. Never fall back to examples on missing data, errors or access loss. Preview actions cannot commit, collect credentials or simulate successful operations. Use the component and state rules above for loading, filtered emptiness, retries and confirmations.

## Visual acceptance

1. Compare desktop homepage and dashboard to their governing images at matching aspect ratios. Inspect hero line breaks, preview size, sidebar/search alignment, KPI rhythm, table hierarchy and right-column order. Check master logo proportions on both surfaces.
2. Exercise all themes at 320, 375, 768, 1024 and 1440 px. At 200% zoom and 320 CSS px reflow, preserve every action and amount. Limit horizontal scroll to inherently two-dimensional content.
3. Target WCAG 2.2 AA. Measure ordinary text at ≥4.5:1, large text at ≥3:1 and essential non-text boundaries and indicators at ≥3:1 against adjacent colours. Test actual enabled states and tinted badges. Pair chart colours and statuses with labels.
4. Keyboard-test sign-in, workspace switching, search, sort, upload, quote confirmation/cancel and receipt retrieval. Require skip link, landmarks, logical headings and unobscured focus. Target ≥24×24 CSS px or applicable spacing exceptions, aiming for 44×44 on touch. Verify screen-reader names, descriptions, announcements and error associations.
5. Test reduced motion, forced colours, long project names and localized INR/USD values. Preserve currency precision and alignment. Never aggregate unlike currencies. Provide chart totals and a text equivalent.
6. Test reviewer versus approver, delegated authority, concurrent or repeated decisions, conflict, quota, provider timeout, empty tenant and missing baseline. Check that loading and stale data cannot appear as confirmed commercial facts.
7. Label all marketing examples illustrative. Validate real entitlements and copy against the PRD. Use genuine product workflow evidence and omit fabricated logos, testimonials, adoption figures and decorative metrics.

## Founder approval and production inputs

Liquid Commitment updates the public direction, default theme and shared agency shell. Preserve approved client navigation, responsive behavior, original identity, Pending quotations and restrictions on generic AI-generated aesthetics.

- Clearly label all illustrative marketing demonstration data. Application dashboards use actual data authorized for the active tenant, project and role.
- Present pending quotations as outstanding decisions. Exclude their values from confirmed revenue and financial loss measures. A distinct revenue-risk score requires a separately approved definition.
- Preserve every critical workflow and authorized action across responsive layouts.
- Original logo lockups and favicon masters remain outstanding production assets.
- WCAG 2.2 AA compliance and responsive conformance remain subject to testing on implemented screens.

### Motion and visual quality

- Use Three.js geometry, GLSL brushed reflections and soft light fields only on the landing page. Keep the HTML dashboard independent and the reading area clear. Use one GSAP clock with ScrollTrigger for grouped entrances without pinning or scroll capture.
- The Editorial Wordmark Marquee sits within the lower 80–100 px of the hero where space permits. Use elegant serif italics, spaced uppercase grotesk, high-contrast serif, monospace and modern sans-serif wordmarks for the six approved audience categories. Use generous spacing, warm charcoal or soft platinum, restrained copper highlights and eased edge masking. The words describe audiences, with no customer endorsement claims. Move seamlessly right to left at about 40 px/s, with bounded scroll acceleration and eased recovery. Continue moving during pointer and focus changes, pause on hidden tabs and offscreen, use the labelled page motion preference in the footer and use wrapping static text for reduced motion. Hide duplicated words from assistive technology.
- The ribbon uses a nominal 1.3× clock with gradual velocity variation and a small deformation around the existing centerline. Keep the platinum and copper finish, dashboard position, silhouette and adaptive rendering. The marquee must share the existing hero surface without covering CTAs or dashboard content.
- Target 60 fps. Measure frames on device, reduce resolution below 24 fps and fall back to the local render with lightweight motion. Pause offscreen and when hidden. Reduced motion and pause keep the full composition still. Handle context loss, resizing and cleanup. Never require WebGL to navigate or understand the product.
- Keep the local 1200 × 630 social image and approved brand assets. Enable indexing and canonical/sitemap URLs only when the approved public HTTPS origin is configured through ORDYN_PUBLIC_URL. Keep development, preview and private screens excluded from indexing.
- Use eased transitions within a hue family, tint shadows and let intentional highlights extend beyond text. Avoid thin small type, wrapped button labels and redundant rules. Hang editorial quotes where appropriate and use svh for mobile views. Retain visible focus, textual urgency, keyboard access and responsive layouts to 320 px without sideways scrolling.
- Use a persistent Subtle Neon Trace on vertical workspace navigation. The 2 px copper rail, restrained warm illumination and fading lower trace glide for about 390 ms on committed route changes. Horizontal filters and navigation use a 260 ms copper Worm Underline. Hover changes text and icons without moving selection. Public dropdown triggers stay transparent and their chevrons turn over 200 ms. Reduced motion applies the selection immediately.

