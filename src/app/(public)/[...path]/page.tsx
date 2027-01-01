import { pageMeta } from "@/app/metadata";
import { IdentityPage } from "@/server/identity-page";
import { publicCatalog } from "@/server/public-catalog";
import { Marketing } from "@/components/marketing";
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ path: string[] }>;
  searchParams: Promise<{
    org?: string;
    error?: string;
    plan?: string;
    region?: string;
    [key:string]:string|undefined;
  }>;
}) {
  const { path } = await params;
  const [page, segment] = path;
  if (
    (path.length === 1 &&
      ["features", "solutions", "terms", "privacy", "pricing", "about", "contact", "security"].includes(
        page,
      )) ||
    (path.length === 2 &&
      page === "solutions" &&
      [
        "web",
        "software",
        "marketing",
        "branding",
        "consulting",
        "video",
      ].includes(segment))
  )
    return <Marketing page={page} segment={segment} catalog={page === "pricing" ? await publicCatalog() : null} />;
  const query=await searchParams;
  const { org, error, plan, region } = query;
  return (
    <IdentityPage
      plan={
        plan && ["Starter", "Growth", "Scale"].includes(plan)
          ? plan + " (" + (region === "IN" ? "INR" : "USD") + ")"
          : undefined
      }
      path={path.join("/")}
      org={org}
      error={error}
      query={query}
    />
  );
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ path: string[] }>;
}) {
  return pageMeta("/" + (await params).path.join("/"));
}
