import { Logo } from "@/components/identity";
import Link from "next/link";
export default function Missing() {
  return (
    <main className="entry">
      <Logo />
      <h1 className="panel-heading">Page unavailable</h1>
      <p>Check the link or sign in to access your workspace.</p>
      <Link href="/login">Sign in</Link>
    </main>
  );
}
