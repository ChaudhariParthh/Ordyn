import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

const control = "w-full min-h-(--control-height) rounded-control border border-input bg-card px-3 py-2 text-base leading-6 text-foreground placeholder:text-muted-foreground disabled:opacity-60 aria-invalid:border-destructive";

export function Input({ className, ...props }: ComponentProps<"input">) {
  return <input className={cn(control, className)} {...props} />;
}

export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return <textarea className={cn(control, "min-h-24 resize-y", className)} {...props} />;
}

export function Select({ className, ...props }: ComponentProps<"select">) {
  return <select className={cn(control, "pr-2", className)} {...props} />;
}

export function Label({ className, ...props }: ComponentProps<"label">) {
  return <label className={cn("text-sm font-medium", className)} {...props} />;
}

export function FieldMessage({ className, error, ...props }: ComponentProps<"p"> & { error?: boolean }) {
  return <p className={cn("text-sm", error ? "text-destructive" : "text-muted-foreground", className)} {...props} />;
}

export function Checkbox({ className, ...props }: Omit<ComponentProps<"input">, "type">) {
  return <input type="checkbox" className={cn("size-5 accent-primary", className)} {...props} />;
}

export function FormErrorSummary({ errors }: { errors: { fieldId: string; message: string }[] }) {
  if (errors.length === 0) return null;
  return (
    <div role="alert" className="rounded-panel border border-destructive bg-destructive-surface p-4 text-sm text-destructive">
      <p className="font-semibold">Check the following fields</p>
      <ul className="mt-2 list-disc space-y-1 pl-5">
        {errors.map(({ fieldId, message }) => <li key={fieldId}><a href={`#${fieldId}`} className="underline underline-offset-2">{message}</a></li>)}
      </ul>
    </div>
  );
}
