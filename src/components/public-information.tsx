const email = "parthchaudhari974@gmail.com";
export const supportEmail = email;
export const supportPhone = "+91 87678 96259";
export const supportTel = "tel:+918767896259";

export const information = {
  about: {
    title: "About Ordyn",
    description: "Every commitment counts. Clarity in scope. Confidence in approvals. Control over revenue.",
    sections: [
      ["Why Ordyn exists", "Unclear project scope and fragmented client approvals can turn agreed work into unpaid revisions and disputed commitments. Ordyn is being built to give agencies and clients a shared record of what was accepted, what changed and what it is worth."],
      ["Who we serve", "Creative and digital agencies, development teams, consultancies and marketing studios delivering client work against an agreed scope."],
      ["Our approach", "Define deliverables and revision allowances, obtain explicit client approvals and quote additional work before it begins. The product is designed to distinguish quoted, approved, invoiced and collected amounts."],
      ["Where the product stands", "Account access, MFA, organization onboarding and authorized workspace access are implemented for local development. Scope management, revision workflows, change orders and financial operations are planned for the MVP. Public product previews use illustrative data."],
      ["Our mission", "Make every commercial commitment clear, traceable and agreed by the people responsible for it."],
    ],
  },
  contact: {
    title: "Contact Ordyn",
    description: "Reach out with product questions, technical support requests or business enquiries.",
    sections: [
      ["General product enquiries", "Ask about Ordyn, its planned workflows or suitability for your agency."],
      ["Technical support", "Describe the issue and the steps to reproduce it. Please remove credentials, recovery codes and confidential client information."],
      ["Business enquiries", "Get in touch about commercial questions, partnerships or product feedback."],
    ],
  },
  security: {
    title: "Security at Ordyn",
    description: "Protecting commitments starts with protecting the people and information behind them.",
    sections: [
      ["Authentication and sessions", "Email/password authentication, email verification, password recovery, Google sign-in and session management are implemented. Local checks cover verification, recovery and session handling. Google consent was also exercised locally."],
      ["Multi-factor authentication", "TOTP and recovery flows are implemented. Agency owners and administrators must satisfy MFA requirements before privileged workspace access. Local checks cover enrollment and enforcement."],
      ["Access and tenant isolation", "Server-side access checks, organization membership and project-scoped client access are implemented. Local database and integration checks reject unauthorized cross-tenant access and privileged operations without required MFA."],
      ["Data handling", "The database includes tenant-scoped relationships, immutable approval records and financial integrity constraints. Private file handling, scan-before-access, retention workflows and operational recovery remain subject to implementation and validation."],
      ["Production readiness", "Ordyn is under active development. The controls described above have implementation and local verification evidence. Hosted runtime, security review, recovery, email delivery, file scanning and capacity validation remain outstanding. Production security certification and independent audit results are unavailable."],
      ["Responsible reporting", "Report potential vulnerabilities privately using the contact below. Include a description, reproduction steps, impact and appropriately redacted evidence. Avoid accessing other accounts, disrupting services or exposing confidential information."],
    ],
  },
  privacy: {
    title: "Privacy policy",
    description: "Draft for owner and legal review before public production launch.",
    sections: [
      ["Current development use", "Local testing only · Version local-v1. Use synthetic project data. Account details, sign-in records and test messages are stored locally. Google sign-in exchanges identity details with Google."],
      ["Information collected", "Account information includes name, email, authentication and verification records, session information and organization or client membership. The planned workspace workflows may store project scope, deliverables, approvals, revisions, quotations, financial records and attachment metadata."],
      ["Purposes", "Information supports account access, authorized collaboration, security, notifications, commercial records and service operation. Optional AI analysis is disabled by default and requires human review if enabled."],
      ["Cookies and preferences", "Session cookies support authentication and session protection. Local browser storage remembers appearance preferences."],
      ["Service providers", "Google is used when you choose Google sign-in. Local development uses PostgreSQL and a local mail sink. The approved deployment architecture proposes Cloudflare Workers, Neon PostgreSQL, private Supabase Storage and transactional email via Brevo or Resend, subject to validation. Razorpay is a conditional billing candidate. Hosted providers and data locations require confirmation before launch."],
      ["Retention and deletion", "The approved product plan includes retention of active project history, advance deletion notices, a 30-day post-termination export opportunity and operational deletion within 90 days of confirmed termination, subject to documented legal obligations. Backup expiration targets are 90 days or less after operational deletion. These are planned requirements pending implementation and legal review."],
      ["Privacy requests", "Contact Ordyn to request access, correction, export or deletion. Requests involving workspace records require appropriate authorization and may be subject to documented legal retention obligations."],
      ["Outstanding review", "Confirm the operator identity, applicable privacy obligations, processing purposes and legal bases, provider disclosures and data locations, request procedures, final retention schedules and data processing agreements before publication as a commercial policy."],
    ],
  },
  terms: {
    title: "Terms of service",
    description: "Draft for owner and legal review before public production launch.",
    sections: [
      ["Current development use", "Local testing only · Version local-v1. Use synthetic project data. No subscription charges or commercial services apply."],
      ["Accounts and acceptable use", "Users should provide accurate account information, protect credentials and MFA recovery codes, and use only the workspaces and projects they are authorized to access. Misuse, unauthorized access and interference with the service are prohibited."],
      ["Agency and client responsibilities", "Agencies should define deliverables, exclusions and revision allowances. Clients should review the relevant version and act only within their designated approval authority. Each party remains responsible for its own commercial decisions."],
      ["Scope, approvals and changes", "The planned workflows preserve approval evidence and scope versions. Additional work requires explicit human agreement. Quotations, approved commitments, invoices and collected payments represent distinct financial states. Ordyn does not independently approve changes or charge agency clients."],
      ["Content and intellectual property", "Users should submit only content they own or have permission to share. Proposed terms should preserve users’ rights in their content and define the limited permissions necessary to provide the service. Final licensing provisions require legal review."],
      ["Plans and trials", "The proposed trial lasts 14 days without a mandatory payment card. Subscription pricing is provisional and configurable. Paid billing, renewal, cancellation and refund arrangements require review and validation before commercial use."],
      ["Availability and account termination", "Ordyn is under development. Production availability and recovery remain subject to validation. The planned termination process includes advance notice, authorized export and deletion subject to approved retention requirements and lawful obligations."],
      ["Outstanding review", "Confirm the contracting entity, governing law, liability provisions, electronic approval validity, intellectual property terms, subscription and refund policies, termination procedures and any commercial service commitments before launch."],
    ],
  },
} as const;

export type InformationPage = keyof typeof information;

export function PublicInformation({ page }: { page: InformationPage }) {
  const content = information[page];
  return (
    <article className="public-information">
      <p className="information-lead">{content.description}</p>
      {page === "contact" && (
        <div className="contact-links">
          <a href={"mailto:" + email}>{email}</a>
          <a href={supportTel}>{supportPhone}</a>
        </div>
      )}
      {content.sections.map(([heading, copy]) => (
        <section key={heading}>
          <h2>{heading}</h2>
          <p>{copy}</p>
        </section>
      ))}
      {page !== "about" && page !== "contact" && (
        <p className="contact-links">
          <a href={"mailto:" + email}>{email}</a>
        </p>
      )}
    </article>
  );
}
