"use client";

import { useTheme } from "next-themes";
import { Toaster as SonnerToaster } from "sonner";

export function Toaster() {
  const { resolvedTheme } = useTheme();

  return (
    <SonnerToaster
      theme={resolvedTheme === "light" ? "light" : "dark"}
      position="bottom-right"
      closeButton
      toastOptions={{
        classNames: {
          toast:
            "border border-line bg-panel text-foreground shadow-panel rounded-xl",
          title: "text-sm font-semibold",
          description: "text-muted-foreground text-xs",
          actionButton: "bg-primary text-primary-foreground",
          closeButton: "border-line bg-panel text-muted-foreground",
        },
      }}
    />
  );
}