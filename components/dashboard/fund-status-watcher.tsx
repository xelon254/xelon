"use client";

import { useEffect } from "react";
import { toast } from "sonner";

import { useAccount } from "@/lib/hooks/use-account";
import { useFundStatusToasts } from "@/lib/hooks/use-fund-status-toasts";

const PENDING_REFRESH_INTERVAL_MS = 30_000;
const POSITION_REFRESH_INTERVAL_MS = 4_000;
const MARGIN_CALL_SEEN_KEY = "xelon:last-margin-call-seen";
const MARGIN_CALL_TOAST_WINDOW_MS = 15 * 60 * 1000;

export function FundStatusWatcher() {
  const {
    requests,
    positions,
    pendingOrders,
    lastMarginCallAt,
    ready,
    mode,
    refresh,
  } = useAccount();

  useFundStatusToasts(requests, ready);

  const hasPendingRequests = requests.some(
    (request) => request.status === "pending",
  );
  const hasLiveActivity =
    positions.length > 0 || pendingOrders.length > 0;

  useEffect(() => {
    if (mode !== "live" || (!hasPendingRequests && !hasLiveActivity)) {
      return;
    }
    const tick = () => {
      if (document.visibilityState === "visible") {
        void refresh();
      }
    };
    const interval = window.setInterval(
      tick,
      hasLiveActivity
        ? POSITION_REFRESH_INTERVAL_MS
        : PENDING_REFRESH_INTERVAL_MS,
    );
    window.addEventListener("focus", tick);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", tick);
    };
  }, [mode, hasPendingRequests, hasLiveActivity, refresh]);

  useEffect(() => {
    if (mode !== "live" || lastMarginCallAt === null) {
      return;
    }
    const stamp = String(lastMarginCallAt);
    try {
      if (window.localStorage.getItem(MARGIN_CALL_SEEN_KEY) === stamp) {
        return;
      }
      window.localStorage.setItem(MARGIN_CALL_SEEN_KEY, stamp);
    } catch {
      // Storage unavailable: still show the warning for this session.
    }
    const ageMs = Date.now() - lastMarginCallAt;
    if (ageMs > MARGIN_CALL_TOAST_WINDOW_MS) {
      return;
    }
    toast.error("Margin call — open trades closed", {
      id: `margin-call-${stamp}`,
      description:
        "Account equity reached $0.00, so all open trades were closed automatically.",
    });
  }, [mode, lastMarginCallAt]);

  return null;
}
