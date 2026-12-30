"use client";

import { ThemeProvider as NextThemesProvider, useTheme } from "next-themes";
import { useSyncExternalStore, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { Select } from "@/components/ui/field";

export function ThemeProvider({ children }: { children: ReactNode }) {
  const path = usePathname();
  return (
    <NextThemesProvider
      attribute="class"
      defaultTheme={
        path.startsWith("/preview/foundations") ? "system" : "light"
      }
      enableSystem
      storageKey="ordyn-theme"
      disableTransitionOnChange
    >
      {children}
    </NextThemesProvider>
  );
}

const subscribe = () => () => {};

export function ThemeSelect({ compact = false }: { compact?: boolean }) {
  const mounted = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  const { theme, setTheme } = useTheme();
  return (
    <label className="flex items-center gap-2 text-sm font-medium">
      <span className={compact ? "sr-only" : undefined}>Appearance</span>
      <Select
        className={compact ? "w-auto max-w-[86px] px-1 text-sm" : "w-28"}
        disabled={!mounted}
        value={mounted ? (theme ?? "system") : "system"}
        onChange={(event) => setTheme(event.target.value)}
      >
        <option value="system">System</option>
        <option value="light">Light</option>
        <option value="dark">Dark</option>
      </Select>
    </label>
  );
}
