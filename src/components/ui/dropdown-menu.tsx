"use client";

import * as Menu from "@radix-ui/react-dropdown-menu";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export const DropdownMenu = Menu.Root;
export const DropdownMenuTrigger = Menu.Trigger;

export function DropdownMenuContent({
  className,
  ...props
}: ComponentProps<typeof Menu.Content>) {
  return (
    <Menu.Portal>
      <Menu.Content
        sideOffset={6}
        align="end"
        className={cn(
          "z-50 min-w-44 max-w-[calc(100vw-2rem)] rounded-panel border border-border bg-popover p-1 text-popover-foreground shadow-overlay",
          className,
        )}
        {...props}
      />
    </Menu.Portal>
  );
}

export function DropdownMenuItem({
  className,
  ...props
}: ComponentProps<typeof Menu.Item>) {
  return (
    <Menu.Item
      className={cn(
        "flex min-h-(--control-height) cursor-pointer items-center rounded-control px-3 py-2 text-sm transition-colors duration-(--feedback-duration) data-[highlighted]:bg-[color-mix(in_srgb,var(--ring)_8%,transparent)] data-[highlighted]:text-ring data-[highlighted]:outline-2 data-[highlighted]:outline-ring data-[disabled]:pointer-events-none data-[disabled]:opacity-60",
        className,
      )}
      {...props}
    />
  );
}
