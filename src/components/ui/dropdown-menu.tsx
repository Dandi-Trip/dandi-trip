"use client";

import type { ComponentProps } from "react";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

const DropdownMenu = Dropdown.Root;
const DropdownMenuTrigger = Dropdown.Trigger;
const DropdownMenuRadioGroup = Dropdown.RadioGroup;

function DropdownMenuContent({ className, sideOffset = 8, ...props }: ComponentProps<typeof Dropdown.Content>) {
  return <Dropdown.Portal><Dropdown.Content sideOffset={sideOffset} className={cn("z-50 min-w-44 border border-border bg-popover p-1 text-popover-foreground shadow-lg", className)} {...props} /></Dropdown.Portal>;
}

function DropdownMenuRadioItem({ className, children, ...props }: ComponentProps<typeof Dropdown.RadioItem>) {
  return <Dropdown.RadioItem className={cn("relative flex cursor-default items-center gap-2 px-3 py-2 pr-8 text-sm outline-none data-highlighted:bg-accent", className)} {...props}>
    {children}
    <Dropdown.ItemIndicator className="absolute right-2"><Check className="size-4" /></Dropdown.ItemIndicator>
  </Dropdown.RadioItem>;
}

export { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem };
