"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Banknote,
  CheckCircle2,
  Clock3,
  CreditCard,
  IdCard,
  LoaderCircle,
  Smartphone,
  Store,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { toast } from "sonner";

import { submitManualDeposit } from "@/app/actions/manual-deposit";
import { checkDepositStatus } from "@/app/actions/mpesa";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  MIN_DEPOSIT_USD,
  formatKes,
  kesFromUsd,
  minKesDeposit,
  usdFromKes,
} from "@/lib/currency";
import { normalizeKenyanPhone } from "@/lib/payments/phone";
import { useAccount } from "@/lib/hooks/use-account";
import type { DepositStatusResult } from "@/lib/services/types";
import { cn, formatMoney } from "@/lib/utils";

type DepositTab = "deposit" | "withdraw";
type Stage = "form" | "confirm" | "processing" | "waiting" | "sent" | "requested";
type LiveFlow = "instant" | "manual";

type PaymentMethod = {
  id: string;
  label: string;
  hint: string;
  icon: LucideIcon;
  disabled?: boolean;
};

const demoMethods: PaymentMethod[] = [
  { id: "card", label: "Card", hint: "Visa / Mastercard", icon: CreditCard },
  {
    id: "bank",
    label: "Bank transfer",
    hint: "1–2 business days",
    icon: Banknote,
  },
  { id: "mobile", label: "Mobile money", hint: "Instant", icon: Smartphone },
];

const liveMethods: PaymentMethod[] = [
  { id: "mpesa", label: "M-Pesa", hint: "STK push", icon: Smartphone },
  {
    id: "card",
    label: "Card",
    hint: "Coming soon",
    icon: CreditCard,
    disabled: true,
  },
  {
    id: "bank",
    label: "Bank",
    hint: "Coming soon",
    icon: Banknote,
    disabled: true,
  },
];

const POLL_INTERVAL_MS = 2000;
const POLL_TIMEOUT_MS = 60_000;
const LIVE_MIN_KES = minKesDeposit();
const LIVE_MAX_KES = 150_000;
const DEMO_MAX_AMOUNT = 1_000_000;
const RECEIPT_PATTERN = /^[A-Z0-9]{8,12}$/;
const TILL_NUMBER = process.env.NEXT_PUBLIC_MPESA_TILL_NUMBER?.trim() ?? "";
const TILL_ACCOUNT_NAME = "Malihub Enterprises";

function isValidPhone(value: string): boolean {
  return normalizeKenyanPhone(value) !== null;
}

type DepositModalProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultTab?: DepositTab;
};

export function DepositModal({
  open,
  onOpenChange,
  defaultTab = "deposit",
}: DepositModalProps) {
  const { balance, deposit, withdraw, mode, kycStatus, kycReason, refresh } =
    useAccount();
  const [tab, setTab] = useState<DepositTab>(defaultTab);
  const [amount, setAmount] = useState("500");
  const [method, setMethod] = useState("card");
  const [phone, setPhone] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [stage, setStage] = useState<Stage>("form");
  const [liveFlow, setLiveFlow] = useState<LiveFlow>("instant");
  const [receipt, setReceipt] = useState("");
  const [receiptError, setReceiptError] = useState<string | null>(null);
  const [manualSubmitting, setManualSubmitting] = useState(false);
  const [sentSummary, setSentSummary] = useState<{
    amount: number;
    receipt: string;
  } | null>(null);

  // Incremented to abandon an in-flight poll loop (new attempt or unmount).
  const pollToken = useRef(0);

  useEffect(() => {
    return () => {
      pollToken.current += 1;
    };
  }, []);

  useEffect(() => {
    if (open) {
      setTab(defaultTab);
      setStage("form");
      setError(null);
      setPhoneError(null);
      setLiveFlow("instant");
      setReceipt("");
      setReceiptError(null);
      setManualSubmitting(false);
      setSentSummary(null);
      const live = defaultTab === "deposit" && mode === "live";
      setAmount(
        live ? String(minKesDeposit()) : defaultTab === "withdraw" ? "50" : "500",
      );
      setPhone("");
      setMethod(live ? "mpesa" : "card");
    }
  }, [open, defaultTab, mode]);

  const liveDeposit = mode === "live" && tab === "deposit";
  const liveWithdraw = mode === "live" && tab === "withdraw";
  const kycBlocked = liveWithdraw && kycStatus !== "approved";
  const manualDeposit = liveDeposit && liveFlow === "manual";
  const methods = liveDeposit ? liveMethods : demoMethods;

  const amountValue = Number.parseFloat(amount);
  const depositMin = liveDeposit ? LIVE_MIN_KES : MIN_DEPOSIT_USD;
  const amountCap = liveDeposit ? LIVE_MAX_KES : DEMO_MAX_AMOUNT;
  const validAmount =
    Number.isFinite(amountValue) &&
    (tab === "deposit"
      ? amountValue >= depositMin &&
        amountValue <= amountCap &&
        (!liveDeposit || Number.isInteger(amountValue))
      : amountValue > 0 && amountValue <= amountCap);

  const methodLabel =
    tab === "deposit" && liveDeposit
      ? (manualDeposit ? "M-Pesa Till (manual)" : "M-Pesa STK Push")
      : methods.find((item) => item.id === method)?.label ?? "Bank transfer";
  const displayAmount = validAmount
    ? liveDeposit
      ? formatKes(amountValue)
      : formatMoney(amountValue)
    : "";

  function reset(nextTab: DepositTab) {
    setTab(nextTab);
    setStage("form");
    setError(null);
    setPhoneError(null);
    setLiveFlow("instant");
    setReceipt("");
    setReceiptError(null);
    setSentSummary(null);
    const live = nextTab === "deposit" && mode === "live";
    setAmount(
      live ? String(minKesDeposit()) : nextTab === "withdraw" ? "50" : "500",
    );
    setMethod(live ? "mpesa" : "card");
    setPhone("");
    pollToken.current += 1;
  }

  function handleSubmit() {
    setError(null);
    setPhoneError(null);
    setReceiptError(null);

    if (kycBlocked) {
      return;
    }

    if (manualDeposit) {
      void submitManual();
      return;
    }

    if (!validAmount) {
      if (tab === "deposit") {
        setError(
          liveDeposit
            ? `Enter a whole amount from ${formatKes(LIVE_MIN_KES)} to ${formatKes(LIVE_MAX_KES)}. Minimum deposit is $${MIN_DEPOSIT_USD}.`
            : `Enter an amount from ${formatMoney(MIN_DEPOSIT_USD)} to ${formatMoney(DEMO_MAX_AMOUNT)}.`,
        );
      } else {
        setError(`Enter an amount up to ${formatMoney(DEMO_MAX_AMOUNT)}.`);
      }
      return;
    }
    if ((liveDeposit || liveWithdraw) && !isValidPhone(phone)) {
      setPhoneError("Enter a valid Safaricom number, e.g. 0712 345 678.");
      return;
    }
    if (tab === "withdraw" && amountValue > balance) {
      setError(`You can withdraw up to ${formatMoney(balance)}.`);
      return;
    }

    if (tab === "withdraw") {
      setStage("confirm");
      return;
    }
    void process();
  }

  async function submitManual() {
    if (!TILL_NUMBER) {
      setError("Manual till deposits are not configured yet.");
      return;
    }

    const code = receipt.replace(/\s+/g, "").toUpperCase();
    if (!RECEIPT_PATTERN.test(code)) {
      setReceiptError("Enter the receipt code from your M-Pesa SMS (e.g. QGH7XXXXX).");
      return;
    }

    if (!validAmount) {
      setError(
        `Enter a whole amount from ${formatKes(LIVE_MIN_KES)} to ${formatKes(LIVE_MAX_KES)}.`,
      );
      return;
    }

    setManualSubmitting(true);
    try {
      const result = await submitManualDeposit({
        amount: amountValue,
        receipt: code,
      });
      if (!result.ok) {
        if (result.error.toLowerCase().includes("receipt")) {
          setReceiptError(result.error);
        } else {
          setError(result.error);
        }
        return;
      }
      await refresh();
      setSentSummary({ amount: amountValue, receipt: code });
      setStage("sent");
      toast.success("Deposit submitted", {
        description: "We will verify your M-Pesa code and credit your balance.",
      });
    } catch {
      setError("Could not submit the deposit. Please try again.");
    } finally {
      setManualSubmitting(false);
    }
  }

  async function process() {
    if (liveDeposit) {
      await processLiveDeposit();
      return;
    }
    if (liveWithdraw) {
      await processLiveWithdraw();
      return;
    }

    setStage("processing");

    const result =
      tab === "deposit"
        ? await deposit(amountValue, { method: methodLabel })
        : await withdraw(amountValue, { method: methodLabel });

    if (!result.ok) {
      setStage("form");
      if (result.reason === "PAYMENTS_NOT_ENABLED") {
        toast.error("Payments are not yet enabled.");
      } else {
        toast.error(tab === "deposit" ? "Deposit failed" : "Withdrawal failed", {
          description:
            result.reason === "INSUFFICIENT_FUNDS"
              ? "The amount exceeds your available balance."
              : "Check the amount and try again.",
        });
      }
      return;
    }

    if (tab === "deposit") {
      toast.success("Deposit received", {
        description: `${formatMoney(amountValue)} via ${methodLabel}. New balance ${formatMoney(balance + amountValue)}.`,
      });
    } else {
      toast.success("Withdrawal requested", {
        description: `${formatMoney(amountValue)} via ${methodLabel}. New balance ${formatMoney(balance - amountValue)}.`,
      });
    }
    setStage("form");
    onOpenChange(false);
  }

  async function processLiveWithdraw() {
    setStage("processing");

    let result;
    try {
      result = await withdraw(amountValue, { phone });
    } catch {
      setStage("form");
      toast.error("Could not request the withdrawal", {
        description: "Check your connection and try again.",
      });
      return;
    }

    if (!result.ok) {
      setStage("form");
      if (result.reason === "INVALID_PHONE") {
        setPhoneError("Enter a valid Safaricom number, e.g. 0712 345 678.");
      } else if (result.reason === "KYC_REQUIRED") {
        await refresh().catch(() => undefined);
        toast.error("Identity verification required", {
          description:
            "Verify your identity under Verification to unlock withdrawals.",
        });
      } else if (result.reason === "INSUFFICIENT_FUNDS") {
        setError(`You can withdraw up to ${formatMoney(balance)}.`);
      } else if (result.reason === "INVALID_AMOUNT") {
        setError(`Enter a withdrawal amount up to ${formatMoney(balance)}.`);
      } else {
        toast.error("Could not request the withdrawal", {
          description: "Please try again.",
        });
      }
      return;
    }

    await refresh();
    setStage("requested");
    toast.success("Withdrawal requested", {
      description: `${formatMoney(amountValue)} to ${phone}. Awaiting admin confirmation.`,
    });
  }

  async function processLiveDeposit() {
    setStage("processing");

    try {
      const result = await deposit(amountValue, { phone });

      if (!result.ok) {
        setStage("form");
        if (result.reason === "INVALID_PHONE") {
          setPhoneError("Enter a valid Safaricom number, e.g. 0712 345 678.");
        } else if (result.reason === "PAYMENTS_NOT_ENABLED") {
          toast.error("M-Pesa STK Push is not configured yet.", {
            description:
              "Add the DARAJA_* variables and SUPABASE_SERVICE_ROLE_KEY to .env.local, then restart the server.",
          });
        } else if (result.reason === "INVALID_AMOUNT") {
          setError(
            `Enter a whole amount from ${formatKes(LIVE_MIN_KES)} to ${formatKes(LIVE_MAX_KES)}. Minimum deposit is $${MIN_DEPOSIT_USD}.`,
          );
        } else if (result.reason === "DARAJA_ERROR") {
          toast.error("STK push request failed", {
            description:
              "Too many attempts or the payment provider rejected the request. Try again shortly.",
          });
        } else {
          toast.error("Deposit failed", {
            description: "Please try again.",
          });
        }
        return;
      }

      setStage("waiting");
      toast.info("Check your phone for the M-Pesa prompt", {
        description: `${formatKes(amountValue)} to ${phone}. Enter your PIN to confirm.`,
      });
      await pollDeposit(result.invoiceId, amountValue);
    } catch {
      setStage("form");
      toast.error("Could not start the deposit", {
        description: "Sign in and try again.",
      });
    }
  }

  async function pollDeposit(invoiceId: string, polledAmount: number) {
    const token = ++pollToken.current;
    const deadline = Date.now() + POLL_TIMEOUT_MS;

    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
      if (pollToken.current !== token) {
        return;
      }

      let status: DepositStatusResult;
      try {
        status = await checkDepositStatus(invoiceId);
      } catch {
        continue;
      }

      if (status.status === "completed") {
        await refresh();
        setStage("form");
        onOpenChange(false);
        toast.success(`Deposit of ${formatKes(polledAmount)} confirmed`, {
          description: `Credited ${formatMoney(usdFromKes(polledAmount))}${
            status.receipt ? ` · M-Pesa receipt ${status.receipt}` : ""
          }.`,
        });
        return;
      }

      if (status.status === "failed") {
        setStage("form");
        toast.error("Deposit failed", { description: status.reason });
        return;
      }
    }

    if (pollToken.current !== token) {
      return;
    }
    setStage("form");
    onOpenChange(false);
    toast.info(
      "No confirmation received. If you paid, your balance will update shortly.",
    );
  }

  const busy = stage === "processing" || stage === "waiting" || manualSubmitting;
  const processing = stage === "processing" || manualSubmitting;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => !processing && onOpenChange(next)}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Manage funds</DialogTitle>
          <DialogDescription>
            Balance {formatMoney(balance)} (≈ {formatKes(kesFromUsd(balance))}) ·{" "}
            {mode === "live"
              ? "STK deposits confirm automatically; manual till/withdrawals need admin confirmation."
              : "movements update your account instantly."}
          </DialogDescription>
        </DialogHeader>

        <div className="mt-4 grid grid-cols-2 gap-1 rounded-lg border border-line bg-panel-soft p-1">
          {(
            [
              { id: "deposit", label: "Deposit", icon: ArrowDownToLine },
              { id: "withdraw", label: "Withdraw", icon: ArrowUpFromLine },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => reset(item.id)}
                aria-pressed={active}
                disabled={busy}
                className={cn(
                  "inline-flex h-9 items-center justify-center gap-1.5 rounded-md text-[12px] font-medium transition-colors",
                  active
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                {item.label}
              </button>
            );
          })}
        </div>

        {liveDeposit && stage !== "sent" ? (
          <div className="mt-3 grid grid-cols-2 gap-1 rounded-lg border border-line bg-panel-soft p-1">
            {(
              [
                {
                  id: "instant",
                  label: "Instant STK Push",
                  icon: Smartphone,
                  soon: false,
                },
                {
                  id: "manual",
                  label: "Manual Till Deposit",
                  icon: Store,
                  soon: false,
                },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = liveFlow === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    if (item.soon) {
                      return;
                    }
                    setLiveFlow(item.id);
                    setError(null);
                    setPhoneError(null);
                    setReceiptError(null);
                  }}
                  aria-pressed={active}
                  disabled={busy || item.soon}
                  title={
                    item.soon
                      ? "Instant STK Push is coming soon"
                      : undefined
                  }
                  className={cn(
                    "inline-flex h-10 items-center justify-center gap-1.5 rounded-md px-2 text-[12px] font-medium transition-colors",
                    active
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground",
                    item.soon && "cursor-not-allowed opacity-55",
                  )}
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="flex flex-col items-start leading-tight">
                    {item.label}
                    {item.soon ? (
                      <span className="text-[9px] font-normal opacity-80">
                        Coming soon
                      </span>
                    ) : null}
                  </span>
                </button>
              );
            })}
          </div>
        ) : null}

        {kycBlocked ? (
          <div className="mt-4 space-y-3 rounded-lg border border-amber-400/25 bg-amber-400/[0.06] p-4 text-[13px]">
            <div className="flex items-center gap-2 font-medium text-amber-200">
              {kycStatus === "pending" ? (
                <Clock3 className="h-4 w-4" aria-hidden="true" />
              ) : (
                <IdCard className="h-4 w-4" aria-hidden="true" />
              )}
              {kycStatus === "pending"
                ? "Verification under review"
                : kycStatus === "rejected"
                  ? "Verification needs attention"
                  : "Identity verification required"}
            </div>
            <p className="text-[12px] leading-relaxed text-muted-foreground">
              {kycStatus === "pending"
                ? "Withdrawals unlock once an admin approves your National ID verification. Deposits stay open."
                : kycStatus === "rejected"
                  ? kycReason ??
                    "Your verification was not approved. Resubmit clear photos to unlock withdrawals."
                  : "Withdrawals are available after your National ID (front, back, and selfie) is verified. Deposits stay open."}
            </p>
            <Button asChild size="sm" onClick={() => onOpenChange(false)}>
              <Link href="/dashboard/verification">
                {kycStatus === "pending"
                  ? "View verification"
                  : kycStatus === "rejected"
                    ? "Resubmit verification"
                    : "Verify identity"}
              </Link>
            </Button>
          </div>
        ) : stage === "sent" ? (
          <div
            className="mt-4 space-y-3 rounded-lg border border-gain/30 bg-gain/[0.06] p-4 text-[13px]"
            role="status"
          >
            <div className="flex items-center gap-2 font-medium text-gain">
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              Payment submitted!
            </div>
            <p className="text-muted-foreground">
              We are verifying your M-Pesa code. Funds will reflect shortly.
            </p>
            {sentSummary ? (
              <p className="font-mono text-[12px] text-muted-foreground">
                {formatKes(sentSummary.amount)} · code {sentSummary.receipt} ·
                credits ≈ {formatMoney(usdFromKes(sentSummary.amount))}
              </p>
            ) : null}
            <p className="text-[11px] text-muted-foreground">
              Your balance updates once an admin approves the deposit.
            </p>
          </div>
        ) : stage === "requested" ? (
          <div
            className="mt-4 space-y-3 rounded-lg border border-primary/30 bg-primary/[0.06] p-4 text-[13px]"
            role="status"
          >
            <div className="flex items-center gap-2 font-medium text-brand">
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              Withdrawal requested
            </div>
            <p className="text-muted-foreground">
              An admin will confirm and send the funds to your M-Pesa number.
              You will be notified here when it is processed.
            </p>
            <p className="font-mono text-[12px] text-muted-foreground">
              {formatMoney(amountValue)} → {phone}
            </p>
            <p className="text-[11px] text-muted-foreground">
              Your balance is debited only after approval.
            </p>
          </div>
        ) : (
          <div className="mt-4 space-y-4">
          {manualDeposit ? (
            <div className="space-y-2 rounded-lg border border-line bg-panel-soft p-3 text-[12px]">
              <div className="flex items-center justify-between gap-3">
                <span className="text-muted-foreground">Till number</span>
                <span className="font-mono font-semibold">
                  {TILL_NUMBER || "Not configured"}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-muted-foreground">Account name</span>
                <span className="font-medium">{TILL_ACCOUNT_NAME}</span>
              </div>
              <ol className="list-decimal space-y-1 pl-4 text-muted-foreground">
                <li>
                  On your phone open M-Pesa → Lipa na M-Pesa → Buy Goods and
                  Services.
                </li>
                <li>
                  Enter the till number and the amount you want to deposit.
                </li>
                <li>
                  Paste the M-Pesa receipt code from the confirmation SMS below.
                </li>
              </ol>
            </div>
          ) : null}
          <div className="space-y-2">
            <Label htmlFor="fund-amount">
              Amount ({liveDeposit ? "KES" : "USD"})
            </Label>
            <Input
              id="fund-amount"
              type="number"
              inputMode="decimal"
              min={tab === "deposit" ? String(depositMin) : "1"}
              max={liveDeposit ? "150000" : "1000000"}
              step="1"
              value={amount}
              onChange={(event) => {
                setAmount(event.target.value);
                setError(null);
              }}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? "fund-error" : undefined}
              disabled={busy}
              className="font-mono tabular-nums"
            />
            {error ? (
              <p id="fund-error" className="text-xs text-loss" role="alert">
                {error}
              </p>
            ) : null}
            {tab === "deposit" ? (
              <p className="text-[11px] text-muted-foreground">
                Minimum deposit{" "}
                {liveDeposit
                  ? `${formatKes(LIVE_MIN_KES)} (≈ ${formatMoney(MIN_DEPOSIT_USD)})`
                  : formatMoney(MIN_DEPOSIT_USD)}
                .
              </p>
            ) : (
              <p className="text-[11px] text-muted-foreground">
                Available to withdraw {formatMoney(balance)}.
                {liveWithdraw
                  ? " Requests are paid after admin confirmation."
                  : ""}
              </p>
            )}
            {liveDeposit && validAmount ? (
              <p className="text-[11px] text-muted-foreground">
                Credits ≈ {formatMoney(usdFromKes(amountValue))} to your USD
                balance.
              </p>
            ) : null}
          </div>

          {(liveDeposit && !manualDeposit) || liveWithdraw ? (
            <div className="space-y-2">
              <Label htmlFor="mpesa-phone">M-Pesa phone</Label>
              <Input
                id="mpesa-phone"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                placeholder="07XX XXX XXX"
                value={phone}
                onChange={(event) => {
                  setPhone(event.target.value);
                  setPhoneError(null);
                }}
                aria-invalid={Boolean(phoneError)}
                aria-describedby={
                  phoneError ? "mpesa-phone-error" : undefined
                }
                disabled={busy}
                className="font-mono tabular-nums"
              />
              {phoneError ? (
                <p
                  id="mpesa-phone-error"
                  className="text-xs text-loss"
                  role="alert"
                >
                  {phoneError}
                </p>
              ) : null}
              <p className="text-[11px] text-muted-foreground">
                {liveWithdraw
                  ? "Funds are sent to this number after an admin confirms the request."
                  : "Safaricom will prompt this number to approve the payment."}
              </p>
            </div>
          ) : null}

          {manualDeposit ? (
            <div className="space-y-2">
              <Label htmlFor="mpesa-receipt">M-Pesa receipt code</Label>
              <Input
                id="mpesa-receipt"
                type="text"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                maxLength={12}
                placeholder="QGH7XXXXX"
                value={receipt}
                onChange={(event) => {
                  setReceipt(
                    event.target.value.toUpperCase().replace(/\s+/g, ""),
                  );
                  setReceiptError(null);
                  setError(null);
                }}
                aria-invalid={Boolean(receiptError)}
                aria-describedby={
                  receiptError ? "mpesa-receipt-error" : undefined
                }
                disabled={busy}
                className="font-mono uppercase tracking-wide"
              />
              {receiptError ? (
                <p
                  id="mpesa-receipt-error"
                  className="text-xs text-loss"
                  role="alert"
                >
                  {receiptError}
                </p>
              ) : null}
              <p className="text-[11px] text-muted-foreground">
                Paste the code from the M-Pesa SMS you received after paying.
              </p>
            </div>
          ) : null}

          {manualDeposit || liveWithdraw ? null : (
          <div className="space-y-2">
            <p className="text-sm font-medium">Method</p>
            <div
              className="space-y-1.5"
              role="radiogroup"
              aria-label="Funding method"
            >
              {methods.map((item) => {
                const Icon = item.icon;
                const active = method === item.id;
                const disabled = busy || item.disabled === true;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setMethod(item.id)}
                    disabled={disabled}
                    className={cn(
                      "flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-left text-[13px] transition-colors",
                      active
                        ? "border-primary/50 bg-primary/[0.07]"
                        : "border-line hover:bg-foreground/[0.025]",
                      disabled && "cursor-not-allowed opacity-50",
                    )}
                  >
                    <Icon
                      className={cn(
                        "h-4 w-4",
                        active ? "text-brand" : "text-muted-foreground",
                      )}
                      aria-hidden="true"
                    />
                    <span className="flex-1 font-medium">{item.label}</span>
                    <span className="text-[10px] text-muted-foreground">
                      {item.hint}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
          )}

          {stage === "confirm" ? (
            <div className="rounded-lg border border-loss/30 bg-loss/[0.06] p-3 text-[12px]">
              {liveWithdraw
                ? `Request a withdrawal of ${formatMoney(amountValue)} to ${phone}? An admin must confirm before funds are sent.`
                : `Withdraw ${formatMoney(amountValue)} via ${methodLabel}? This cannot be reversed.`}
            </div>
          ) : null}

          {stage === "waiting" ? (
            <div className="flex items-start gap-3 rounded-lg border border-primary/30 bg-primary/[0.06] p-3 text-[12px]">
              <LoaderCircle
                className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-brand"
                aria-hidden="true"
              />
              <div>
                <p className="font-medium">Waiting for M-Pesa confirmation…</p>
                <p className="text-muted-foreground">
                  Approve the prompt on your phone. This window closes
                  automatically after 60 seconds.
                </p>
              </div>
            </div>
          ) : null}
          </div>
        )}

        <DialogFooter>
          {stage === "sent" || stage === "requested" || kycBlocked ? (
            <Button
              type="button"
              onClick={() => onOpenChange(false)}
              className="w-full sm:w-auto"
            >
              Close
            </Button>
          ) : stage === "confirm" ? (
            <>
              <Button
                type="button"
                variant="outline"
                onClick={() => setStage("form")}
              >
                Back
              </Button>
              <Button type="button" variant="destructive" onClick={process}>
                Confirm withdrawal
              </Button>
            </>
          ) : stage === "waiting" ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              className="w-full sm:w-auto"
            >
              Close
            </Button>
          ) : (
            <Button
              type="button"
              onClick={handleSubmit}
              disabled={busy || !validAmount}
              aria-busy={busy}
              className="w-full sm:w-auto"
            >
              {processing ? (
                <>
                  <LoaderCircle className="animate-spin" aria-hidden="true" />
                  Processing…
                </>
              ) : manualDeposit ? (
                "Submit confirmation"
              ) : tab === "deposit" ? (
                `Deposit ${displayAmount}`
              ) : liveWithdraw ? (
                `Request withdrawal ${displayAmount}`
              ) : (
                `Withdraw ${displayAmount}`
              )}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
