import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export function Input({ className, type, ...props }: ComponentProps<"input">) {
  return <input type={type} data-slot="input" className={cn("h-11 w-full min-w-0 border border-input bg-background px-3 text-base outline-none focus-visible:ring-3 focus-visible:ring-ring/55 disabled:opacity-50", className)} {...props} />;
}
