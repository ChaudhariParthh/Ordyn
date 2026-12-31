import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { Workspace } from "@/components/workspace";
import { screens } from "@/components/screens";

export default async function PreviewLayout({
  params,
  children,
}: {
  params: Promise<{ portal: string }>;
  children: ReactNode;
}) {
  const { portal } = await params;
  if (portal !== "agency" && portal !== "client") notFound();
  const client = portal === "client";
  return (
    <Workspace client={client} pages={screens(client)}>
      {children}
    </Workspace>
  );
}
