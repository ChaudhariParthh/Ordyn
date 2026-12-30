import type { ComponentProps } from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex min-h-(--control-height) items-center justify-center gap-2 rounded-control px-4 py-2 text-sm font-semibold transition-colors duration-(--feedback-duration) disabled:cursor-not-allowed disabled:opacity-60 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-[color-mix(in_srgb,var(--primary)_90%,var(--primary-foreground))] active:bg-[color-mix(in_srgb,var(--primary)_80%,var(--primary-foreground))]",
        public: "bg-public-primary text-public-primary-foreground hover:bg-[color-mix(in_srgb,var(--public-primary)_90%,var(--obsidian))] active:bg-[color-mix(in_srgb,var(--public-primary)_85%,var(--obsidian))]",
        outline: "border border-input bg-card text-foreground hover:bg-muted active:bg-muted",
        ghost: "text-foreground hover:bg-muted active:bg-muted",
        destructive: "bg-destructive-surface text-destructive border border-destructive hover:underline active:bg-destructive/15",
        link: "text-foreground underline-offset-4 hover:underline px-1",
      },
      size: { default: "", icon: "min-w-(--control-height) px-2" },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

type ButtonProps = ComponentProps<"button"> & VariantProps<typeof buttonVariants> & { asChild?: boolean };

export function Button({ className, variant, size, asChild = false, type = "button", ...props }: ButtonProps) {
  const classes = cn(buttonVariants({ variant, size, className }));
  if (asChild) return <Slot className={classes} {...props} />;
  return <button type={type} className={classes} {...props} />;
}
