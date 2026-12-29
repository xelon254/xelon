"use client";

import { useEffect } from "react";

import { useAccount } from "@/lib/hooks/use-account";
import { useFundStatusToasts } from "@/lib/hooks/use-fund-status-toasts";

const REFRESH_INTERVAL_MS = 30_000;

export function FundStatusWatcher() {
  const { requests, ready, mode, refresh } = useAccount();

  useFundStatusToasts(requests, ready);

  const hasPendingRequests = requests.some(
    (request) => request.status === "pending",
  );

  useEffect(() => {
    if (mode !== "live" || !hasPendingRequests) {
      return;
    }
    const tick = () => {
      if (document.visibilityState === "visible") {
        void refresh();
      }
    };
    const interval = window.setInterval(tick, REFRESH_INTERVAL_MS);
    window.addEventListener("focus", tick);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", tick);
    };
  }, [mode, hasPendingRequests, refresh]);

  return null;
}
