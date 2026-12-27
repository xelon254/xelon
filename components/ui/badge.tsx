import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold leading-5",
  {
    variants: {
      variant: {
        default: "border-primary/25 bg-primary/10 text-brand",
        secondary: "border-line bg-secondary text-secondary-foreground",
        outline: "border-line bg-transparent text-muted-foreground",
        success: "border-gain/25 bg-gain/10 text-gain",
        destructive: "border-loss/25 bg-loss/10 text-loss",
        warning: "border-amber-400/25 bg-amber-400/10 text-amber-300",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <div className={cn(badgeVariants({ variant }), className)} {...props} />
  );
}

export { Badge, badgeVariants };