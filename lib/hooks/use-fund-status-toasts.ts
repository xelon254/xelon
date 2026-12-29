"use client";

import { useEffect, useRef } from "react";
import { toast } from "sonner";

import { formatKes } from "@/lib/currency";
import type { FundRequest } from "@/lib/services/types";
import { formatMoney } from "@/lib/utils";

const SEEN_KEY = "xelon.request-status";

type SeenMap = Record<string, string>;

function readSeen(): SeenMap | null {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(SEEN_KEY);
    if (!raw) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) {
      return null;
    }
    return Object.fromEntries(
      Object.entries(parsed).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    );
  } catch {
    return null;
  }
}

function writeSeen(value: SeenMap): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(SEEN_KEY, JSON.stringify(value));
  } catch {
    // Private mode: toasts still work for this session.
  }
}

function notify(request: FundRequest): void {
  const target = request.phone ?? "your M-Pesa number";
  const reason = request.reason?.trim();

  if (request.kind === "deposit") {
    if (request.source === "crypto") {
      const asset = request.asset ?? "Crypto";
      if (request.status === "approved") {
        toast.success("Crypto deposit approved", {
          description: `${formatMoney(request.amountUsd)} credited · ${asset}.`,
        });
      } else if (request.status === "rejected") {
        toast.error("Crypto deposit rejected", {
          description:
            reason ??
            "The transaction was not credited. Contact support if you need help.",
        });
      }
      return;
    }

    if (request.status === "approved") {
      toast.success("Deposit approved", {
        description: `${formatMoney(request.amountUsd)} credited · ${formatKes(request.amount)}.`,
      });
    } else if (request.status === "rejected") {
      toast.error("Deposit rejected", {
        description: reason ?? "The receipt was not credited. Open Wallet to resend it.",
      });
    }
    return;
  }

  if (request.status === "approved") {
    toast.success("Withdrawal approved", {
      description: `${formatMoney(request.amount)} sent to ${target}.`,
    });
  } else if (request.status === "rejected") {
    toast.error("Withdrawal rejected", {
      description: reason ?? `${formatMoney(request.amount)} to ${target} was not sent.`,
    });
  }
}

/**
 * Shows a one-off toast the first time a request is seen as approved or
 * rejected. The first observation only records a baseline so existing history
 * does not toast on every sign-in.
 */
export function useFundStatusToasts(
  requests: FundRequest[],
  ready: boolean,
): void {
  const seenRef = useRef<SeenMap | null>(null);

  useEffect(() => {
    if (!ready) {
      return;
    }

    if (seenRef.current === null) {
      const stored = readSeen();
      if (!stored) {
        const baseline: SeenMap = {};
        for (const request of requests) {
          baseline[request.id] = request.status;
        }
        writeSeen(baseline);
        seenRef.current = baseline;
        return;
      }
      seenRef.current = stored;
    }

    const seen = seenRef.current;
    let changed = false;

    for (const request of requests) {
      const previous = seen[request.id];
      if (previous === request.status) {
        continue;
      }
      seen[request.id] = request.status;
      changed = true;
      if (
        previous !== undefined &&
        (request.status === "approved" || request.status === "rejected")
      ) {
        notify(request);
      }
    }

    if (changed) {
      writeSeen(seen);
    }
  }, [requests, ready]);
}
