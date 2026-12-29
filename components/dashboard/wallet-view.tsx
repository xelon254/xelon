"use client";

import { useState } from "react";
import Link from "next/link";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Banknote,
  Clock3,
  Coins,
  CreditCard,
  IdCard,
  LoaderCircle,
  Receipt,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Smartphone,
} from "lucide-react";
import { toast } from "sonner";

import { resendDeposit } from "@/app/actions/manual-deposit";
import { DepositModal } from "@/components/dashboard/deposit-modal";
import { EmptyState } from "@/components/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { formatKes, kesFromUsd } from "@/lib/currency";
import { useAccount } from "@/lib/hooks/use-account";
import { useFlash } from "@/lib/hooks/use-flash";
import type { FundRequest } from "@/lib/services/types";
import { cn, formatMoney } from "@/lib/utils";

const methodIcons = {
  Card: CreditCard,
  "Bank transfer": Banknote,
  "Mobile money": Smartphone,
  "M-Pesa": Smartphone,
  "M-Pesa till": Smartphone,
  "M-Pesa withdrawal": ArrowUpFromLine,
} as const;

const requestDate = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
});

function regionLabel(request: FundRequest) {
  const asset = request.asset ?? "Crypto";
  return request.network ? `${asset} · ${request.network}` : asset;
}

function shortTx(hash: string | null) {
  if (!hash) {
    return "";
  }
  return `${hash.slice(0, 8)}…${hash.slice(-6)}`;
}

function statusBadge(request: FundRequest) {
  if (request.status === "pending") {
    return (
      <Badge variant="warning">
        <Clock3 className="h-3 w-3" aria-hidden="true" />
        {request.kind === "deposit" ? "Awaiting approval" : "Awaiting confirmation"}
      </Badge>
    );
  }
  return <Badge variant="destructive">Rejected</Badge>;
}

export function WalletView() {
  const {
    balance,
    bonusBalance,
    transactions,
    requests,
    mode,
    kycStatus,
    kycReason,
    refresh,
  } = useAccount();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"deposit" | "withdraw">("deposit");
  const [refreshing, setRefreshing] = useState(false);
  const [resendingId, setResendingId] = useState<string | null>(null);
  const flash = useFlash(balance);
  const withdrawableBalance = Math.max(
    0,
    Math.round(
      (balance - Math.min(Math.max(bonusBalance, 0), Math.max(balance, 0))) * 100,
    ) / 100,
  );

  const deposited = transactions
    .filter((item) => item.type === "deposit")
    .reduce((total, item) => total + item.amount, 0);
  const withdrawn = transactions
    .filter((item) => item.type === "withdraw")
    .reduce((total, item) => total + item.amount, 0);

  const openRequests = requests
    .filter((request) => request.status === "pending")
    .sort((a, b) => b.createdAt - a.createdAt);
  const rejectedDeposits = requests
    .filter((request) => request.kind === "deposit" && request.status === "rejected")
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 3);
  const activeRequests = [...openRequests, ...rejectedDeposits]
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 6);

  function openWith(nextTab: "deposit" | "withdraw") {
    setTab(nextTab);
    setOpen(true);
  }

  async function handleRefresh() {
    setRefreshing(true);
    try {
      await refresh();
      toast.success("Wallet updated", {
        description: "Balance and funding requests are up to date.",
      });
    } finally {
      setRefreshing(false);
    }
  }

  async function handleResend(request: FundRequest) {
    setResendingId(request.id);
    const result = await resendDeposit(request.id);
    setResendingId(null);

    if (!result.ok) {
      toast.error("Could not resend", { description: result.error });
      return;
    }

    toast.success("Sent for review", {
      description: `${request.reference ?? "Deposit"} is back in the approval queue.`,
    });
    await refresh();
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="eyebrow">Wallet</p>
          <h1 className="mt-1.5 text-2xl font-bold tracking-tight sm:text-[28px]">
            Funds &amp; transactions
          </h1>
          <p className="mt-1 text-[13px] text-muted-foreground">
            Move money in and out of your trading account.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={handleRefresh}
          disabled={refreshing}
          aria-busy={refreshing}
        >
          {refreshing ? (
            <LoaderCircle className="animate-spin" aria-hidden="true" />
          ) : (
            <RefreshCw aria-hidden="true" />
          )}
          {refreshing ? "Refreshing…" : "Refresh"}
        </Button>
      </div>

      {mode === "live" && kycStatus !== "approved" ? (
        <Card
          className={cn(
            "p-4",
            kycStatus === "rejected"
              ? "border-loss/30 bg-loss/[0.05]"
              : kycStatus === "pending"
                ? "border-amber-400/25 bg-amber-400/[0.05]"
                : "border-primary/20 bg-primary/[0.04]",
          )}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-start gap-3">
              <span
                className={cn(
                  "grid h-9 w-9 shrink-0 place-items-center rounded-lg border",
                  kycStatus === "rejected"
                    ? "border-loss/25 bg-loss/10 text-loss"
                    : kycStatus === "pending"
                      ? "border-amber-400/25 bg-amber-400/10 text-amber-300"
                      : "border-primary/20 bg-primary/10 text-brand",
                )}
              >
                {kycStatus === "rejected" ? (
                  <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                ) : kycStatus === "pending" ? (
                  <Clock3 className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <IdCard className="h-4 w-4" aria-hidden="true" />
                )}
              </span>
              <div className="min-w-0">
                <p className="text-[13px] font-bold">
                  {kycStatus === "pending"
                    ? "Verification under review"
                    : kycStatus === "rejected"
                      ? "Verification needs attention"
                      : "Verify your identity to withdraw"}
                </p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  {kycStatus === "pending"
                    ? "Withdrawals stay locked until your National ID check is approved. Deposits remain open."
                    : kycStatus === "rejected"
                      ? kycReason ??
                        "Your verification was not approved. Resubmit clear photos to unlock withdrawals."
                      : "Deposits stay open. Upload your National ID (front and back) and a selfie to unlock withdrawals."}
                </p>
              </div>
            </div>
            <Button asChild size="sm" variant="outline">
              <Link href="/dashboard/verification">
                {kycStatus === "pending"
                  ? "View verification"
                  : kycStatus === "rejected"
                    ? "Resubmit verification"
                    : "Start verification"}
              </Link>
            </Button>
          </div>
        </Card>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
        <Card className="relative overflow-hidden p-6">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,rgba(255,207,1,0.12),transparent_60%)]"
          />
          <div className="relative">
            <div className="flex items-center justify-between gap-3">
              <p className="text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                {mode === "live" && bonusBalance > 0
                  ? "Total balance"
                  : "Available balance"}
              </p>
              <Badge variant="outline" className="font-mono text-[9px]">
                USD
              </Badge>
            </div>
            <p
              className={cn(
                "mt-3 font-mono text-[34px] font-bold leading-none tracking-tight tabular-nums sm:text-[38px]",
                flash === "flash-up" && "animate-flash-up",
                flash === "flash-down" && "animate-flash-down",
              )}
            >
              {formatMoney(balance)}
            </p>
            <p className="mt-1.5 text-[12px] text-muted-foreground">
              ≈ {formatKes(kesFromUsd(balance))}
            </p>
            {mode === "live" && bonusBalance > 0 ? (
              <p className="mt-1 text-[11px] text-muted-foreground">
                Locked bonus {formatMoney(bonusBalance)} · Withdrawable{" "}
                {formatMoney(withdrawableBalance)}
              </p>
            ) : null}
            <div className="mt-5 flex flex-wrap gap-2">
              <Button type="button" onClick={() => openWith("deposit")}>
                <ArrowDownToLine aria-hidden="true" />
                Deposit
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => openWith("withdraw")}
              >
                <ArrowUpFromLine aria-hidden="true" />
                Withdraw
              </Button>
            </div>
            <p className="mt-4 text-[10px] text-muted-foreground">
              {mode === "live"
                ? "Live account. Deposits are credited after approval; withdrawals need a verified ID and are paid after confirmation."
                : "Practice funds. Switch to a live account to deposit."}
            </p>
          </div>
        </Card>

        <div className="grid grid-cols-2 gap-4">
          <Card className="p-5">
            <p className="text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
              Total deposits
            </p>
            <p className="mt-2 font-mono text-xl font-bold tabular-nums text-brand">
              {formatMoney(deposited)}
            </p>
            <p className="mt-1 text-[10px] text-muted-foreground">
              {transactions.filter((item) => item.type === "deposit").length}{" "}
              movements
            </p>
          </Card>
          <Card className="p-5">
            <p className="text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
              Total withdrawals
            </p>
            <p className="mt-2 font-mono text-xl font-bold tabular-nums">
              {formatMoney(withdrawn)}
            </p>
            <p className="mt-1 text-[10px] text-muted-foreground">
              {transactions.filter((item) => item.type === "withdraw").length}{" "}
              movements
            </p>
          </Card>
        </div>
      </div>

      {activeRequests.length > 0 ? (
        <Card className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-line/70 px-5 py-4">
            <div>
              <p className="text-sm font-bold">Funding requests</p>
              <p className="text-[11px] text-muted-foreground">
                Pending and rejected deposits and withdrawals
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleRefresh}
              disabled={refreshing}
            >
              <RefreshCw
                className={refreshing ? "animate-spin" : undefined}
                aria-hidden="true"
              />
              Refresh
            </Button>
          </div>
          <ul className="divide-y divide-line/60">
            {activeRequests.map((request) => {
              const isDeposit = request.kind === "deposit";
              const isCrypto = isDeposit && request.source === "crypto";
              const resending = resendingId === request.id;
              const tx = shortTx(request.reference);
              return (
                <li key={`${request.kind}-${request.id}`} className="px-5 py-3.5">
                  <div className="flex items-center gap-3">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-line bg-panel-soft">
                      {isDeposit ? (
                        isCrypto ? (
                          <Coins
                            className="h-4 w-4 text-brand"
                            aria-hidden="true"
                          />
                        ) : (
                          <ArrowDownToLine
                            className="h-4 w-4 text-brand"
                            aria-hidden="true"
                          />
                        )
                      ) : (
                        <ArrowUpFromLine
                          className="h-4 w-4 text-brand"
                          aria-hidden="true"
                        />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] font-bold">
                        {isCrypto
                          ? `Crypto deposit · ${regionLabel(request)}`
                          : isDeposit
                            ? `Till deposit${request.reference ? ` · ${request.reference}` : ""}`
                            : `Withdrawal to ${request.phone ?? "M-Pesa"}`}
                      </p>
                      <p className="text-[10px] text-muted-foreground">
                        {requestDate.format(request.createdAt)}
                        {isCrypto && tx ? ` · tx ${tx}` : ""}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="font-mono text-[13px] font-bold tabular-nums">
                        {isDeposit && !isCrypto
                          ? formatKes(request.amount)
                          : formatMoney(request.amount)}
                      </p>
                      <div className="mt-1 flex justify-end">
                        {statusBadge(request)}
                      </div>
                    </div>
                  </div>
                  {request.status === "rejected" ? (
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-loss/25 bg-loss/[0.05] px-3 py-2">
                      <p className="text-[11px] text-muted-foreground">
                        {request.reason ??
                          (isCrypto
                            ? "This crypto deposit was not approved. Contact support if you need help."
                            : "This request was not approved. Resend it if you already paid.")}
                      </p>
                      {isDeposit && !isCrypto ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => handleResend(request)}
                          disabled={resending}
                          aria-busy={resending}
                        >
                          {resending ? (
                            <LoaderCircle
                              className="animate-spin"
                              aria-hidden="true"
                            />
                          ) : (
                            <RotateCcw aria-hidden="true" />
                          )}
                          Resend for approval
                        </Button>
                      ) : null}
                    </div>
                  ) : (
                    <p className="mt-2 text-[11px] text-muted-foreground">
                      {isCrypto
                        ? "Your balance updates after an admin confirms your payment."
                        : isDeposit
                          ? "Your balance updates once an admin approves this deposit."
                          : "Funds are sent after an admin confirms this request."}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
      ) : null}

      <Card className="overflow-hidden">
        <div className="flex items-center justify-between border-b border-line/70 px-5 py-4">
          <div>
            <p className="text-sm font-bold">Transactions</p>
            <p className="text-[11px] text-muted-foreground">
              Deposits and withdrawals on this account
            </p>
          </div>
          <Badge variant="outline" className="text-[9px]">
            {transactions.length}
          </Badge>
        </div>

        {transactions.length === 0 ? (
          <EmptyState
            icon={Receipt}
            title="No transactions yet"
            description="Your deposits and withdrawals will be listed here with timestamps and methods."
            action={
              <Button type="button" size="sm" onClick={() => openWith("deposit")}>
                Make a deposit
              </Button>
            }
          />
        ) : (
          <ul className="divide-y divide-line/60">
            {transactions.map((item) => {
              const Icon = item.method.startsWith("Crypto")
                ? Coins
                : methodIcons[item.method as keyof typeof methodIcons] ??
                  Banknote;
              const positive = item.type === "deposit";
              return (
                <li
                  key={item.id}
                  className="flex items-center gap-3 px-5 py-3.5"
                >
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-line bg-panel-soft">
                    <Icon className="h-4 w-4 text-brand" aria-hidden="true" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] font-bold capitalize">
                      {item.type}
                    </p>
                    <p className="text-[10px] text-muted-foreground">
                      {item.method}
                      {item.kesAmount !== undefined
                        ? ` · ${formatKes(item.kesAmount)}`
                        : ""}
                      {item.bonusAmount
                        ? ` · +${formatMoney(item.bonusAmount)} locked bonus`
                        : ""}{" "}
                      ·{" "}
                      {new Intl.DateTimeFormat("en-US", {
                        dateStyle: "medium",
                        timeStyle: "short",
                      }).format(item.createdAt)}
                    </p>
                  </div>
                  <span
                    className={cn(
                      "font-mono text-[13px] font-bold tabular-nums",
                      positive ? "text-gain" : "text-loss",
                    )}
                  >
                    {positive ? "+" : "−"}
                    {formatMoney(item.amount)}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <DepositModal open={open} onOpenChange={setOpen} defaultTab={tab} />
    </div>
  );
}
