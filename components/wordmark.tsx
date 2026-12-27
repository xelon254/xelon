import Image from "next/image";

import { cn } from "@/lib/utils";

type WordmarkProps = {
  className?: string;
  size?: "sm" | "md" | "lg";
  showMark?: boolean;
};

const sizeStyles = {
  sm: {
    mark: "h-6 w-6 rounded-[7px]",
    text: "text-[15px]",
    gap: "gap-2",
  },
  md: {
    mark: "h-8 w-8 rounded-[10px]",
    text: "text-[19px]",
    gap: "gap-2.5",
  },
  lg: {
    mark: "h-10 w-10 rounded-xl",
    text: "text-2xl",
    gap: "gap-3",
  },
} as const;

export function Wordmark({
  className,
  size = "md",
  showMark = true,
}: WordmarkProps) {
  const styles = sizeStyles[size];

  return (
    <span className={cn("inline-flex items-center", styles.gap, className)}>
      {showMark ? (
        <span
          aria-hidden="true"
          className={cn(
            "relative shrink-0 overflow-hidden border border-primary/30 shadow-[0_0_22px_-8px_rgba(255,207,1,0.55)]",
            styles.mark,
          )}
        >
          <Image
            src="/brand/xm-mark.png"
            alt=""
            width={128}
            height={128}
            className="h-full w-full object-cover"
          />
        </span>
      ) : null}
      <span
        className={cn(
          "font-bold leading-none tracking-tight text-foreground",
          styles.text,
        )}
      >
        Xelon<span className="text-brand"> Market</span>
      </span>
    </span>
  );
}