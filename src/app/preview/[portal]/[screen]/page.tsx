import { notFound } from "next/navigation";
import { PreviewContent } from "@/components/workspace";
import { screens } from "@/components/screens";
export const metadata = {
  robots: { index: false },
  title: "Ordyn · Illustrative preview",
};
export default async function Preview({
  params,
}: {
  params: Promise<{ portal: string; screen: string }>;
}) {
  const { portal, screen } = await params;
  if (portal !== "agency" && portal !== "client") notFound();
  const pages = screens(portal === "client");
  if (!Object.hasOwn(pages, screen)) notFound();
  return (
    <PreviewContent
      key={portal + screen}
      client={portal === "client"}
      screen={screen}
      pages={pages}
    />
  );
}
