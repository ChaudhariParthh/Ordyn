import { pageMeta } from "@/app/metadata";
import { Marketing } from "@/components/marketing";

export default function Home() {
  return <Marketing />;
}

export const metadata = pageMeta("/");
