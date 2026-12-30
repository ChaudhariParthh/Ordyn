import { projects, orders } from "./illustrations";
export type Screen = {
  title: string;
  subtitle: string;
  links?: Record<string, string>;
  columns?: string[];
  rows?: string[][];
  targets?: string[];
  facts?: Record<string, string>;
  fields?: string[];
  actions?: string[];
};
export type Pages = Record<string, Screen>;
const projectColumns = [
  "Project",
  "Client",
  "Approved net",
  "Accepted",
  "Approval",
  "Status",
];
const orderColumns = [
  "Order",
  "Project",
  "Description",
  "Net change",
  "Status",
  "Published",
];
const sharedHistory = [
  ["20 Dec", "Change order approved", "CO-005 · v1", "+₹1,50,000"],
  ["16 Dec", "Scope approved", "v1", "₹5,00,000"],
];
const terms = {
  "Effective version": "v2 · Includes CO-005",
  "Approved net": "₹6,50,000",
  Delivery: "28 February",
  Homepage: "Responsive design · 2 revision rounds",
  Languages: "English and Hindi · 1 revision round",
  Exclusions: "Translation and hosting",
  "Commercial approver": "Mira Shah",
};
const request = {
  title: "Translation services",
  subtitle: "CR-008 · Orion Website Redesign",
  facts: {
    Request: "Supply Hindi copy for all seven pages",
    Deliverable: "Localized pages",
    Status: "Under review",
    Submitted: "22 December",
  },
};
const finance = {
  "Approved net": "₹6,50,000",
  "Pending quotations": "₹0",
  "Invoiced net": "₹2,00,000",
  Tax: "₹36,000",
  "Invoiced gross": "₹2,36,000",
  "Collected gross": "₹1,18,000",
  "Uninvoiced net": "₹4,50,000",
  "Outstanding gross": "₹1,18,000",
};
const eventColumns = ["Date", "Reference", "Event", "Net", "Tax", "Gross"];
const events = [
  ["23 Dec", "PAY-03", "Receipt", "₹1,00,000", "₹18,000", "₹1,18,000"],
  ["21 Dec", "INV-04", "Invoice", "₹2,00,000", "₹36,000", "₹2,36,000"],
];
export function screens(client: boolean): Pages {
  const pages: Pages = {
    dashboard: { title: "Dashboard", subtitle: "Illustrative data" },
    projects: {
      title: client ? "Assigned projects" : "Projects",
      subtitle: "Delivery status and agreed value in INR.",
      columns: projectColumns,
      rows: client ? projects.slice(0, 1) : projects,
      targets: (client ? projects.slice(0, 1) : projects).map(
        (_, i) => "project" + i,
      ),
      links: client ? {} : { "New Project": "new-project" },
    },
    scope: {
      title: "Scope Agreements",
      subtitle: "Effective agreements and their published versions.",
      columns: ["Project", "Version", "Approved net", "Status"],
      rows: [["Orion Website Redesign", "v2", "₹6,50,000", "Approved"]],
      targets: ["agreement"],
    },
    agreement: {
      title: "Scope agreement",
      subtitle: "Orion Website Redesign · Immutable record",
      facts: terms,
      links: {
        "Version history": "versions",
        Deliverables: "deliverables",
        ...(client
          ? { "Review proposed scope": "scope-review" }
          : { "Edit draft": "edit-scope" }),
      },
    },
    versions: {
      title: "Scope versions",
      subtitle: "Orion Website Redesign · Published snapshots",
      columns: ["Version", "Effective", "Amendment", "Approved net"],
      rows: [
        ["v2", "20 Dec", "CO-005 · Multilingual support", "₹6,50,000"],
        ["v1", "16 Dec", "Original agreement", "₹5,00,000"],
      ],
      targets: ["agreement", "original"],
    },
    original: {
      title: "Original agreement · v1",
      subtitle: "Superseded by v2 on 20 December",
      facts: {
        "Approved net": "₹5,00,000",
        Delivery: "14 February",
        Homepage: "Responsive design · 2 rounds",
        Exclusions: "Additional languages and hosting",
        Receipt: "16 Dec · Mira Shah · Approved",
      },
      links: { "Current scope": "agreement" },
    },
    deliverables: {
      title: "Deliverables",
      subtitle: "Orion Website Redesign · 5 of 7 accepted",
      columns: ["Deliverable", "Submission", "Rounds used", "Status"],
      rows: [
        ["Homepage", "v2", "1 / 2", "Pending"],
        ["Localized pages", "—", "0 / 1", "In progress"],
        ...[
          "Navigation",
          "Design system",
          "Contact form",
          "About page",
          "Footer",
        ].map((x) => [x, "v1", "0 / 1", "Accepted"]),
      ],
      targets: ["review"],
    },
    review: {
      title: "Homepage · v2",
      subtitle: "Orion Website Redesign · Deliverable review",
      facts: {
        "Acceptance criteria":
          "Responsive navigation and accessible contact form",
        "Shared asset": "homepage-v2.pdf · Preview unavailable",
        "Shared feedback": "Keep the contact link visible on mobile.",
        "Revision allowance": "1 of 2 remaining",
        "Designated approver": "Mira Shah",
      },
      links: client
        ? { "Request revision": "revision", "Review decision": "decision" }
        : { "Manage revisions": "revisions", "Submit version": "submit" },
      fields: ["Shared feedback"],
      actions: ["Comment"],
    },
    decision: {
      title: "Review decision",
      subtitle: "Homepage · v2 · Designated approver only",
      facts: {
        Effect: "Acceptance closes this submission. No change to price.",
        Project: "Orion Website Redesign",
      },
      fields: ["Reason for rejection"],
      actions: ["Accept deliverable", "Reject"],
    },
    revision: {
      title: "Request a revision",
      subtitle: "Homepage · v2 · 1 included round remaining",
      fields: ["Requested changes", "Supporting link"],
      actions: ["Send request"],
    },
    approvals: {
      title: client ? "Awaiting your review" : "Approvals",
      subtitle: "Pending decisions by version.",
      columns: ["Review", "Project", "Version", "Expiry", "Status"],
      rows: [
        ["Homepage", projects[0][0], "v2", "31 Dec", "Pending"],
        ...(client
          ? []
          : orders
              .slice(0, 2)
              .map((r) => [r[0], r[1], "v1", "31 Dec", "Pending"])),
      ],
      targets: client ? ["review"] : ["review", "order0", "order1"],
      links: { History: "history" },
    },
    requests: {
      title: "Change requests",
      subtitle: "Additional work and scope questions.",
      links: { "New request": "new-request", "Change orders": "orders" },
      columns: ["Request", "Project", "Submitted", "Status"],
      rows: [
        [
          "CR-008 · Translation services",
          projects[0][0],
          "22 Dec",
          "Under review",
        ],
      ],
      targets: ["request"],
    },
    "new-request": {
      title: "New change request",
      subtitle: "Orion Website Redesign",
      fields: ["Deliverable", "Requested change", "Evidence link"],
      actions: ["Submit request"],
    },
    request: client
      ? request
      : {
          ...request,
          fields: ["Internal assessment", "Assignee", "Disposition"],
          links: { "Create quotation": "new-order" },
          actions: ["Save assessment"],
        },
    orders: {
      title: "Change Orders",
      subtitle: "Published quotes and additional work in INR.",
      columns: orderColumns,
      rows: client ? orders.slice(2) : orders,
      targets: client ? ["order2"] : ["order0", "order1", "order2"],
      links: client
        ? {
            "Change requests": "requests",
            "Review sample quote": "quote-review",
          }
        : { "Change requests": "requests", "New quotation": "new-order" },
    },
    history: {
      title: "Project history",
      subtitle: "Orion Website Redesign · Shared decision receipts",
      columns: ["Date", "Decision", "Version", "Net value"],
      rows: sharedHistory,
      targets: ["order2", "original"],
    },
    notifications: {
      title: "Notifications",
      subtitle: "Review requests and shared decisions.",
      columns: ["Notification", "Date", "State"],
      rows: [
        ["Homepage v2 ready for review", "24 Dec", "Unread"],
        ["CO-005 approved", "20 Dec", "Read"],
      ],
      targets: ["review", "order2"],
      actions: ["Mark all read"],
    },
    account: {
      title: "Account settings",
      subtitle: "Appearance preferences apply to this browser.",
      fields: [
        "Display name",
        "Email",
        "New password",
        "Notification preferences",
      ],
      facts: {
        "Two-factor authentication":
          "Required for organization owners and administrators",
        Sessions: "Unavailable in preview",
      },
      actions: ["Manage MFA", "Revoke sessions", "Save profile"],
    },
  };
  projects.forEach(([title, name, value, progress, approval, status], i) => {
    if (client && i) return;
    pages["project" + i] = {
      title,
      subtitle: name + " · " + status,
      facts: {
        "Approved net": value,
        "Accepted deliverables": progress,
        Approval: approval,
        ...(i ? {} : { Contact: "Nexora Agency", Delivery: "28 February" }),
      },
      links: i
        ? { Projects: "projects" }
        : {
            Scope: "agreement",
            Deliverables: "deliverables",
            Changes: "requests",
            History: "history",
            ...(client
              ? {}
              : { Financials: "financials", Settings: "edit-project" }),
          },
    };
  });
  orders.forEach(([id, name, description, amount, status, date], i) => {
    if (client && i !== 2) return;
    pages["order" + i] = {
      title: id + " · " + description,
      subtitle: name + " · v1 · " + status,
      facts: {
        Published: date,
        "Base scope": "v1",
        "Net change": amount,
        Tax: ["+₹21,600", "+₹13,500", "+₹27,000"][i],
        Schedule: "+14 days",
        "Additional revisions": "1 round",
        Expiry: "31 December",
        Decision:
          i === 2
            ? "Approved by Mira Shah · 20 Dec · Applied to v2"
            : "Awaiting commercial approval",
      },
      links:
        i === 2
          ? { Agreement: "agreement" }
          : { "Version history": "order-history" },
      actions: i === 2 ? [] : ["Withdraw quotation"],
    };
  });
  if (client)
    return {
      ...pages,
      "scope-review": {
        title: "Scope review · v3",
        subtitle: "Separate decision example · Orion Website Redesign",
        facts: {
          ...terms,
          "Effective version": "v2 · unchanged until approval",
          Proposal: "Extend delivery from 28 February to 7 March",
          Price: "No change",
          Authority: "Mira Shah · Commercial approver",
        },
        fields: ["Change request or rejection reason"],
        actions: ["Approve scope v3", "Reject", "Request changes"],
      },
      "quote-review": {
        title: "Review change order",
        subtitle:
          "Separate decision example · CO-008 · v1 · Orion Website Redesign",
        facts: {
          "Base agreement": "v2",
          Change: "Translate seven pages",
          "Net change": "+₹45,000",
          Tax: "+₹8,100",
          "Total increase": "+₹53,100",
          "Resulting net": "₹6,95,000",
          "Schedule impact": "+5 days",
          "Included revisions": "1 round",
          Expiry: "31 December",
          Authority: "Mira Shah · Commercial approver",
        },
        fields: ["Reason for rejection"],
        actions: ["Approve change order", "Reject quotation"],
      },
    };
  return {
    ...pages,

    "scope-preview": {
      title: "Draft scope · v3",
      subtitle: "Review changes before publishing to Orion Technologies.",
      facts: {
        ...terms,
        Change: "Delivery moves to 7 March. No change to price.",
      },
      actions: ["Publish for approval"],
    },
    "quote-preview": {
      title: "Quotation preview",
      subtitle: "CO-008 · v1 · Orion Website Redesign",
      facts: {
        Request: "CR-008 · Translation services",
        Quantity: "7 pages",
        Net: "+₹45,000",
        Tax: "+₹8,100",
        Schedule: "+5 days",
        Allowance: "1 round",
        Expiry: "31 December",
      },
      actions: ["Publish quotation"],
    },
    onboarding: {
      title: "Set up your agency",
      subtitle: "14-day Growth trial · No card required",
      fields: ["Organization name", "Time zone", "Default currency"],
      links: {
        "Invite team": "team",
        "Add client": "new-client",
        "Create project": "new-project",
      },
      actions: ["Create organization"],
    },
    clients: {
      title: "Clients",
      subtitle: "Organizations and designated representatives.",
      columns: ["Client", "Project", "Status"],
      rows: projects.map(([p, c, , , , s]) => [c, p, s]),
      targets: ["contact", "project1", "project2", "project3", "project4"],
      links: { "Add client": "new-client" },
    },
    contact: {
      title: "Orion Technologies",
      subtitle: "Client details and invitations",
      facts: {
        Representative: "Mira Shah",
        Authority: "Commercial and deliverable decisions",
        Project: projects[0][0],
      },
      links: { Project: "project0", "Manage authority": "authority" },
      fields: ["Client name", "Contact email"],
      actions: ["Save changes", "Send invitation"],
    },
    authority: {
      title: "Approval authority",
      subtitle: "Orion Website Redesign · Changes are audited",
      fields: [
        "Current representative",
        "Delegate or replacement",
        "Decision type",
        "Start date",
        "End date",
        "Reason",
      ],
      actions: ["Confirm delegation", "Replace approver"],
    },
    "new-client": {
      title: "Add client",
      subtitle: "Client collaborators do not use agency seats.",
      fields: ["Client name", "Representative", "Contact email"],
      actions: ["Create client"],
    },
    ...Object.fromEntries(
      ["new-project", "edit-project"].map((key, i) => [
        key,
        {
          title: i ? "Project settings" : "New Project",
          subtitle:
            "Set planned dates separately from approved delivery terms.",
          fields: [
            "Project name",
            "Client",
            "Manager",
            "Assigned members",
            "Currency",
            "Start date",
            "Planned delivery",
            "Commercial approver",
            "Deliverable approver",
          ],
          actions: [i ? "Save changes" : "Create project"],
        },
      ]),
    ),
    "edit-scope": {
      title: "Edit scope",
      subtitle: "Orion Website Redesign · Draft based on v2",
      fields: [
        "Deliverable",
        "Acceptance criteria",
        "Included rounds",
        "Exclusions",
        "Net budget",
        "Tax",
        "Delivery date",
      ],
      links: {
        "Compare with v2": "agreement",
        "Preview draft": "scope-preview",
      },
      actions: ["Save draft", "Preview and publish"],
    },
    submit: {
      title: "New submission",
      subtitle: "Homepage · Private files require a clean scan before release.",
      fields: [
        "File (25 MB maximum)",
        "External link",
        "Client notes",
        "Internal notes",
      ],
      actions: ["Preview submission", "Publish"],
    },
    revisions: {
      title: "Revision management",
      subtitle: "Homepage · 1 of 2 rounds used",
      facts: {
        "Round 1": "Mobile navigation · v1",
        "Open feedback": "Keep the contact link visible on mobile.",
      },
      fields: ["Classification", "Round", "Correction or reversal reason"],
      actions: [
        "Group into round",
        "Record agency correction",
        "Reverse round",
      ],
    },
    "new-order": {
      title: "Additional quotation",
      subtitle: "Draft · Check for conflicting amendments before publishing.",
      fields: [
        "Project",
        "Change request",
        "Base version",
        "Affected deliverable",
        "Line item",
        "Quantity",
        "Net amount",
        "Tax rate",
        "Schedule impact",
        "Revision allowance",
        "Expiry date",
      ],
      links: { "Preview terms": "quote-preview" },
      actions: ["Save draft", "Preview and publish"],
    },
    "order-history": {
      title: "Quotation history",
      subtitle: "Pending quotations · Initial versions",
      columns: ["Order", "Version", "Published", "Status"],
      rows: orders.slice(0, 2).map((r) => [r[0], "v1", r[5], r[4]]),
      targets: ["order0", "order1"],
    },
    revenue: {
      title: "Revenue",
      subtitle: "Approved commitments by project · INR · 24 Dec",
      columns: ["Project", "Approved net", "Pending net"],
      rows: projects.map((p, i) => [
        p[0],
        p[2],
        ["₹0", "₹75,000", "₹0", "₹0", "₹1,20,000"][i],
      ]),
      targets: ["financials", "project1", "project2", "project3", "project4"],
      links: { "Revenue reports": "reports" },
    },
    financials: {
      title: "Project financials",
      subtitle: "Orion Website Redesign · INR · As of 24 Dec",
      facts: finance,
      columns: eventColumns,
      rows: events,
      links: { "Invoices & payments": "ledger", "Record event": "record" },
    },
    ledger: {
      title: "Invoices & payments",
      subtitle: "Manual records · Orion Website Redesign",
      columns: eventColumns,
      rows: events,
      links: { "Record or correct": "record" },
    },
    record: {
      title: "Record financial event",
      subtitle: "External records only. Corrections retain the original entry.",
      fields: [
        "Event type",
        "Reference",
        "Event date",
        "Allocation",
        "Net amount",
        "Tax",
        "Gross amount",
        "Original entry",
        "Reason",
      ],
      actions: ["Preview balances", "Confirm entry"],
    },
    reports: {
      title: "Revenue reports",
      subtitle:
        "Orion Technologies · Orion Website Redesign · INR · Balances at 24 Dec",
      facts: finance,
      fields: ["Client", "Project", "Currency", "Period"],
      columns: eventColumns,
      rows: events,
      actions: ["Export CSV"],
    },
    team: {
      title: "Team",
      subtitle: "Agency members and invitations · 2 of 10 seats",
      columns: ["Member", "Role", "Access", "Status"],
      rows: [
        ["Parth", "Owner", "All projects", "Active"],
        ["Alex", "Member", "Orion Website Redesign", "Active"],
      ],
      fields: ["Email", "Role", "Project assignments"],
      actions: ["Invite member", "Revoke invitation"],
    },
    settings: {
      title: "Organization settings",
      subtitle: "Nexora Agency · Owner controls require fresh authentication.",
      fields: [
        "Organization name",
        "Logo",
        "Time zone",
        "Default currency",
        "New owner",
      ],
      links: {
        Subscription: "subscription",
        "Audit & export": "audit",
        Account: "account",
        Onboarding: "onboarding",
      },
      actions: ["Save settings", "Transfer ownership"],
    },
    subscription: {
      title: "Subscription & usage",
      subtitle:
        "Growth · 14-day trial · Subscription billing is separate from project invoices.",
      facts: {
        "Agency seats": "2 / 10",
        "Active projects": "4 / 50",
        Storage: "1 GB / 50 GB",
        "AI analyses": "Disabled · 250 monthly allowance",
        "Payment method": "No card required during trial",
      },
      actions: ["Change plan", "Manage payment", "Cancel subscription"],
    },
    audit: {
      title: "Audit & export",
      subtitle: "Immutable activity · Nexora Agency",
      columns: ["Date", "Actor", "Event", "Target"],
      rows: [
        ["20 Dec", "Mira Shah", "Approved", "CO-005 · v1"],
        ["16 Dec", "Mira Shah", "Approved", "Scope v1"],
      ],
      fields: ["Export scope", "From date", "To date"],
      actions: ["Request export"],
    },
  };
}
