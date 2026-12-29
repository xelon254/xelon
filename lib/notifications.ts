import { formatKes } from "@/lib/currency";
import type { FundRequest } from "@/lib/services/types";
import { formatMoney } from "@/lib/utils";

export type NotificationIcon =
  | "shield"
  | "check"
  | "trend"
  | "news"
  | "deposit"
  | "withdraw"
  | "alert";

export type NotificationTone = "default" | "success" | "error" | "info";

export type NotificationItem = {
  id: string;
  title: string;
  body: string;
  icon: NotificationIcon;
  tone: NotificationTone;
  /** Set for live fund events; null for the fixed welcome items. */
  createdAt: number | null;
  /** Pre-rendered label for fixed items. */
  timeLabel: string | null;
};

const staticNotifications: NotificationItem[] = [
  {
    id: "welcome",
    title: "Welcome to Xelon Market",
    body: "Your workspace is ready. Set up your profile and explore the markets.",
    icon: "shield",
    tone: "default",
    createdAt: null,
    timeLabel: "Just now",
  },
  {
    id: "profile",
    title: "Your profile is set up",
    body: "Your account details and preferences are stored securely.",
    icon: "check",
    tone: "default",
    createdAt: null,
    timeLabel: "2 hours ago",
  },
  {
    id: "metals",
    title: "New metal CFDs added: XAGUSD",
    body: "Silver is now available alongside gold with live bid/ask pricing.",
    icon: "trend",
    tone: "default",
    createdAt: null,
    timeLabel: "Yesterday",
  },
  {
    id: "calendar",
    title: "Economic calendar updated",
    body: "This week's market events are available on the Markets page.",
    icon: "news",
    tone: "default",
    createdAt: null,
    timeLabel: "2 days ago",
  },
];

const WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_FUND_NOTIFICATIONS = 12;

function describeRequest(request: FundRequest): NotificationItem {
  const shortReason = request.reason?.trim();

  if (request.kind === "deposit") {
    if (request.source === "crypto") {
      const asset = request.asset ?? "Crypto";
      const network = request.network ? ` (${request.network})` : "";
      const tx = request.reference
        ? ` · tx ${request.reference.slice(0, 8)}…${request.reference.slice(-6)}`
        : "";
      if (request.status === "pending") {
        return {
          id: `crypto-deposit-pending-${request.id}`,
          title: "Crypto deposit submitted",
          body: `${formatMoney(request.amount)} ${asset}${network}${tx} is awaiting admin approval.`,
          icon: "deposit",
          tone: "info",
          createdAt: request.createdAt,
          timeLabel: null,
        };
      }
      if (request.status === "approved") {
        return {
          id: `crypto-deposit-approved-${request.id}`,
          title: "Crypto deposit approved",
          body: `${formatMoney(request.amountUsd)} credited from ${asset}${network}${tx}.`,
          icon: "deposit",
          tone: "success",
          createdAt: request.processedAt ?? request.createdAt,
          timeLabel: null,
        };
      }
      return {
        id: `crypto-deposit-rejected-${request.id}`,
        title: "Crypto deposit rejected",
        body: `${formatMoney(request.amount)} ${asset}${network}${tx} was not credited. ${
          request.reason?.trim() ?? "Contact support if you need help."
        }`,
        icon: "alert",
        tone: "error",
        createdAt: request.processedAt ?? request.createdAt,
        timeLabel: null,
      };
    }

    const code = request.reference ? ` · ${request.reference}` : "";
    if (request.status === "pending") {
      return {
        id: `deposit-pending-${request.id}`,
        title: "Deposit submitted",
        body: `${formatKes(request.amount)}${code} is awaiting admin approval.`,
        icon: "deposit",
        tone: "info",
        createdAt: request.createdAt,
        timeLabel: null,
      };
    }
    if (request.status === "approved") {
      return {
        id: `deposit-approved-${request.id}`,
        title: "Deposit approved",
        body: `${formatMoney(request.amountUsd)} credited from ${formatKes(request.amount)}${code}.`,
        icon: "deposit",
        tone: "success",
        createdAt: request.processedAt ?? request.createdAt,
        timeLabel: null,
      };
    }
    return {
      id: `deposit-rejected-${request.id}`,
      title: "Deposit rejected",
      body: `${formatKes(request.amount)}${code} was not credited. ${
        shortReason ?? "Open your wallet to resend the confirmation."
      }`,
      icon: "alert",
      tone: "error",
      createdAt: request.processedAt ?? request.createdAt,
      timeLabel: null,
    };
  }

  const target = request.phone ?? "your M-Pesa number";
  if (request.status === "pending") {
    return {
      id: `withdraw-pending-${request.id}`,
      title: "Withdrawal requested",
      body: `${formatMoney(request.amount)} to ${target} is awaiting admin confirmation.`,
      icon: "withdraw",
      tone: "info",
      createdAt: request.createdAt,
      timeLabel: null,
    };
  }
  if (request.status === "approved") {
    return {
      id: `withdraw-approved-${request.id}`,
      title: "Withdrawal approved",
      body: `${formatMoney(request.amount)} was sent to ${target}.`,
      icon: "withdraw",
      tone: "success",
      createdAt: request.processedAt ?? request.createdAt,
      timeLabel: null,
    };
  }
  return {
    id: `withdraw-rejected-${request.id}`,
    title: "Withdrawal rejected",
    body: `${formatMoney(request.amount)} to ${target} was not sent. ${
      shortReason ?? "Contact support if you need help."
    }`,
    icon: "alert",
    tone: "error",
    createdAt: request.processedAt ?? request.createdAt,
    timeLabel: null,
  };
}

/** Fund events first (newest first), then the fixed welcome items. */
export function buildNotifications(requests: FundRequest[]): NotificationItem[] {
  const cutoff = Date.now() - WINDOW_MS;
  const fund = requests
    .filter((request) => request.createdAt >= cutoff)
    .sort(
      (a, b) =>
        (b.processedAt ?? b.createdAt) - (a.processedAt ?? a.createdAt),
    )
    .slice(0, MAX_FUND_NOTIFICATIONS)
    .map(describeRequest);

  return [...fund, ...staticNotifications];
}

export function relativeTime(value: number): string {
  const diff = Date.now() - value;
  if (diff < 60_000) {
    return "Just now";
  }
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 60) {
    return `${minutes}m ago`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours}h ago`;
  }
  const days = Math.floor(hours / 24);
  if (days < 7) {
    return `${days}d ago`;
  }
  return new Intl.DateTimeFormat("en-US", { dateStyle: "medium" }).format(
    new Date(value),
  );
}
