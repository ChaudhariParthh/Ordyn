"use client";

import { useState, type ComponentProps, type ReactNode } from "react";
import { Menu } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "../ui/dialog";

export function PublicContainer({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("public-container", className)} {...props} />;
}

export function AgencyShell({ navigation, header, children }: { navigation: ReactNode; header?: ReactNode; children: ReactNode }) {
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <div className="agency-grid min-w-0 overflow-clip rounded-panel border border-border bg-background">
      <aside aria-label="Agency workspace" className="agency-sidebar hidden min-w-0 p-4 lg:block">{navigation}</aside>
      <div className="min-w-0">
        <div className="app-topbar flex flex-wrap items-center gap-3 border-b border-border bg-card px-4">
          <Dialog open={menuOpen} onOpenChange={setMenuOpen}>
            <DialogTrigger asChild><Button variant="outline" size="icon" className="lg:hidden" aria-label="Open workspace navigation"><Menu aria-hidden="true" /></Button></DialogTrigger>
            <DialogContent placement="right" className="agency-sidebar bg-sidebar text-sidebar-foreground">
              <DialogTitle>Workspace navigation</DialogTitle>
              <DialogDescription className="text-sidebar-muted">Choose a workspace destination.</DialogDescription>
              <div onClick={(event) => { if (event.target instanceof Element && event.target.closest("a[href]")) setMenuOpen(false); }}>{navigation}</div>
            </DialogContent>
          </Dialog>
          {header}
        </div>
        <div className="app-container py-6">{children}</div>
      </div>
    </div>
  );
}

export function ClientShell({ header, children }: { header: ReactNode; children: ReactNode }) {
  return (
    <div className="min-w-0 rounded-panel border border-border bg-background">
      <div className="app-topbar flex flex-wrap items-center gap-3 border-b border-border bg-card px-4">{header}</div>
      <div className="document-container mx-auto px-4 py-6 sm:px-6">{children}</div>
    </div>
  );
}
