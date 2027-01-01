import type { Metadata } from "next";

/** Only an explicitly approved HTTPS public origin is eligible for indexing. */
export function publicOrigin(): URL | undefined {
  const configured = process.env.ORDYN_PUBLIC_URL;
  if (!configured) return;
  try {
    const url = new URL(configured);
    if (
      url.protocol === "https:" &&
      url.hostname !== "localhost" &&
      !url.username &&
      !url.password &&
      url.pathname === "/" &&
      !url.search &&
      !url.hash
    )
      return url;
  } catch {
    return;
  }
}

export const publicPages: Record<string, string> = {
  "/": "Ordyn — Every commitment counts.",
  "/features": "Scope, approvals and revenue tracking",
  "/solutions": "Agency solutions",
  "/pricing": "Pricing and plan comparison",
  "/about": "About Ordyn",
  "/contact": "Contact Ordyn",
  "/security": "Security at Ordyn",
  "/solutions/web": "Web development agencies",
  "/solutions/software": "Software development teams",
  "/solutions/marketing": "Digital marketing agencies",
  "/solutions/branding": "Creative and branding studios",
  "/solutions/consulting": "Consultancy firms",
  "/solutions/video": "Video production agencies",
};
export function pageMeta(path: string): Metadata {
  const legalDraft = path === "/privacy" || path === "/terms";
  const informationDescriptions: Record<string, string> = {
    "/about": "Learn why Ordyn is building a shared record of agency scope, approvals and commercial commitments.",
    "/contact": "Contact Ordyn for product questions, technical support or business enquiries.",
    "/security": "Read about Ordyn’s implemented security controls and outstanding production validation.",
    "/privacy": "Draft Ordyn privacy policy covering account data, workspace information and planned retention.",
    "/terms": "Draft Ordyn terms covering account responsibilities, commitments and proposed subscriptions.",
  };
  const title = legalDraft
    ? path === "/privacy" ? "Privacy policy" : "Terms of service"
    : Object.hasOwn(publicPages, path) ? publicPages[path] : null;
  if (!title)
    return {
      title:
        (
          {
            "/login": "Sign in",
            "/signup": "Create your account",
            "/agency/dashboard": "Agency dashboard",
            "/agency/settings/billing": "Plan and usage",
            "/agency/settings/organization": "Organization settings",
            "/agency/settings/team": "Team and invitations",
            "/client/dashboard": "Client dashboard",
            "/account": "Account security",
            "/forgot-password": "Recover your account",
            "/reset-password": "Reset password",
            "/verify-email": "Verify your email",
            "/mfa": "Verify your sign-in",
            "/recovery": "Use recovery code",
            "/select-workspace": "Select workspace",
            "/agency/onboarding": "Create organization",
            "/terms-acceptance": "Accept terms and privacy notice",
            "/terms": "Terms",
            "/privacy": "Privacy",
          } as Record<string, string>
        )[path] ?? "Ordyn",
      robots: { index: false, follow: false },
    };
  const name = path === "/" ? title : title + " · Ordyn";
  const origin = publicOrigin();
  const url = origin ? new URL(path, origin) : undefined;
  const description =
    informationDescriptions[path] ?? (path === "/"
      ? "Define project scope, secure client approvals and protect the value of your work with Ordyn."
      : path === "/pricing"
        ? "Compare Ordyn plans and regional pricing for agency scope, approvals and change management."
        : path.startsWith("/solutions")
          ? `Manage scope, approval decisions and additional work with Ordyn. ${title}.`
          : "Explore scope agreements, client approvals, revisions, change orders and revenue tracking in Ordyn.");
  const images = [
    {
      url: origin ? new URL("/ordyn-social.png", origin) : "/ordyn-social.png",
      width: 1200,
      height: 630,
      alt: "Ordyn — Every commitment counts. A platinum ribbon surrounds an illustrative agency dashboard.",
    },
  ];
  return {
    title: name,
    description,
    ...(url ? { alternates: { canonical: url } } : {}),
    openGraph: {
      type: "website",
      siteName: "Ordyn",
      title: name,
      ...(url ? { url } : {}),
      description,
      images,
    },
    twitter: { card: "summary_large_image", title: name, description, images },
    robots: { index: !legalDraft && !!origin, follow: !legalDraft && !!origin },
  };
}
