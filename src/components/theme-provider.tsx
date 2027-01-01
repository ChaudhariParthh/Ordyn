"use client";

import { ThemeProvider as NextThemesProvider, useTheme } from "next-themes";
import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import { Moon, Sun } from "lucide-react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "./ui/tooltip";

export function ThemeProvider({ children }: { children: ReactNode }) {
  return (
    <NextThemesProvider
      attribute="class"
      defaultTheme="system"
      enableSystem
      storageKey="ordyn-theme"
      disableTransitionOnChange
    >
      {children}
    </NextThemesProvider>
  );
}

const subscribe = () => () => {};

export function ThemeToggle() {
  const mounted = useSyncExternalStore(subscribe, () => true, () => false);
  const { resolvedTheme, setTheme } = useTheme();
  const dark = mounted && resolvedTheme === "dark";
  const label = dark ? "Switch to light mode" : "Switch to dark mode";
  return (
    <TooltipProvider delayDuration={250}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            className="theme-toggle"
            data-dark={dark}
            aria-label={mounted ? label : "Toggle color theme"}
            disabled={!mounted}
            onClick={() => setTheme(dark ? "light" : "dark")}
          >
            <Moon aria-hidden="true" className="theme-moon" />
            <Sun aria-hidden="true" className="theme-sun" />
          </button>
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}


const accountThemeVersionKey = "ordyn-account-theme-version";

// Apply the saved account appearance once per revision/device. The existing
// workspace toggle can still change the local appearance without repeated DB writes.
export function applyAccountTheme(theme: "system" | "light" | "dark", version: string, setTheme: (value:string)=>void) {
  try {
    if (localStorage.getItem(accountThemeVersionKey) === version) return;
    setTheme(theme);
    localStorage.setItem(accountThemeVersionKey, version);
  } catch {
    setTheme(theme);
  }
}

export function AccountThemeSync({theme,version}:{theme:"system"|"light"|"dark";version:string|null}) {
  const {setTheme}=useTheme();
  useEffect(()=>{
    if(version)applyAccountTheme(theme,version,setTheme);
  },[theme,version,setTheme]);
  return null;
}
