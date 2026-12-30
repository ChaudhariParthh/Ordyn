"use client";
import Link from "next/link";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { ReactNode } from "react";
export function Logo({ reverse = false }: { reverse?: boolean }) {
  return (
    <Link
      href="/"
      aria-label="Ordyn"
      className={"lockup " + (reverse ? "reverse" : "")}
    />
  );
}
export type Links = Record<string, string>;
export function Menu({
  children,
  links,
  label,
}: {
  children: ReactNode;
  links: Links;
  label?: string;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger aria-label={label} className="menu-trigger">
        {children}
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        {Object.entries(links).map(([title, url]) => (
          <DropdownMenuItem key={title} asChild>
            <Link href={url}>{title}</Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
