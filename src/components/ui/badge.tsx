import type { ComponentProps } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva("inline-flex max-w-full items-center rounded-control px-2 py-1 text-xs leading-4 font-medium break-words", {
  variants: {
    tone: {
      success: "bg-success-surface text-success",
      pending: "bg-pending-surface text-pending",
      destructive: "bg-destructive-surface text-destructive",
      info: "bg-info-surface text-info",
      neutral: "bg-neutral-surface text-neutral",
    },
  },
  defaultVariants: { tone: "neutral" },
});

export function Badge({ className, tone, ...props }: ComponentProps<"span"> & VariantProps<typeof badgeVariants>) {
  return <span className={cn(badgeVariants({ tone, className }))} {...props} />;
}
