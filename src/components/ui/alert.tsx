import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

const tones = {
  success: "border-success text-success bg-success-surface",
  pending: "border-pending text-pending bg-pending-surface",
  destructive: "border-destructive text-destructive bg-destructive-surface",
  info: "border-info text-info bg-info-surface",
  neutral: "border-border text-neutral bg-neutral-surface",
};

export function Alert({ tone = "info", announce = false, className, ...props }: ComponentProps<"div"> & { tone?: keyof typeof tones; announce?: boolean }) {
  return <div role={announce ? (tone === "destructive" ? "alert" : "status") : undefined} className={cn("rounded-panel border p-4 text-sm leading-5", tones[tone], className)} {...props} />;
}

export function Skeleton({ className, ...props }: ComponentProps<"div">) {
  return <div aria-hidden="true" className={cn("rounded-control bg-muted", className)} {...props} />;
}
