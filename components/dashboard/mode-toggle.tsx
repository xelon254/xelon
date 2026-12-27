"use client";

import { useDataMode } from "@/lib/hooks/use-data-mode";
import { setMode } from "@/lib/services/mode";
import type { DataMode } from "@/lib/services/types";
import { cn } from "@/lib/utils";

const OPTIONS: { value: DataMode; label: string }[] = [
  { value: "demo", label: "Practice" },
  { value: "live", label: "Live" },
];

export interface ModeToggleProps {
  className?: string;
}

export function ModeToggle({ className }: ModeToggleProps) {
  const mode = useDataMode();

  return (
    <div
      role="group"
      aria-label="Data mode"
      className={cn(
        "items-center rounded-full border border-line bg-panel p-0.5",
        className,
      )}
    >
      {OPTIONS.map((option) => {
        const active = option.value === mode;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => setMode(option.value)}
            className={cn(
              "rounded-full px-2.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-[0.08em] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              active
                ? option.value === "live"
                  ? "bg-gain text-[color:var(--trade-buy-foreground)] shadow-[0_0_12px_hsl(var(--gain)/0.55)]"
                  : "bg-accent text-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}