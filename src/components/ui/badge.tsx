import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center rounded-md border px-2.5 py-0.5 text-xs font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2",
  {
    variants: {
      variant: {
        default: "border-transparent bg-primary text-primary-foreground shadow hover:bg-primary/80",
        secondary:
          "border-transparent bg-secondary text-secondary-foreground hover:bg-secondary/80",
        destructive:
          "border-transparent bg-destructive text-destructive-foreground shadow hover:bg-destructive/80",
        outline: "text-foreground",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>, VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return <div className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export interface ChipButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof badgeVariants> {}

/**
 * A badge you press: a filter chip, a suggested value. A Badge is a div, so a
 * click handler on one reached the mouse and nothing else (R627); this is a
 * real button, so Tab reaches it and Enter or Space press it. When it is one
 * of a set, or on/off, give it aria-pressed.
 */
function ChipButton({ className, variant, type = "button", ...props }: ChipButtonProps) {
  return (
    <button
      type={type}
      className={cn(badgeVariants({ variant }), "cursor-pointer", className)}
      {...props}
    />
  );
}

export { Badge, ChipButton, badgeVariants };
