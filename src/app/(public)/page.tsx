import { pageMeta } from "@/app/metadata";
import { publicCatalog } from "@/server/public-catalog";
import { Marketing } from "@/components/marketing";

export default async function Home() {
  return <Marketing catalog={await publicCatalog()} />;
}

export const metadata = pageMeta("/");
