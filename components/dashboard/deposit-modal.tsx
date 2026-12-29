"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Banknote,
  CheckCircle2,
  Clock3,
  Coins,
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
import { getCryptoDepositOptions } from "@/app/actions/nowpayments";
import { CryptoCheckout } from "@/components/dashboard/crypto-checkout";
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
  MAX_DEPOSIT_KES,
  MIN_DEPOSIT_USD,
  formatKes,
  kesFromUsd,
  minKesDeposit,
  usdFromKes,
} from "@/lib/currency";
import { normalizeKenyanPhone } from "@/lib/payments/phone";
import { parseMpesaDepositMessage } from "@/lib/payments/mpesa-message";
import type { CryptoDepositOptions } from "@/lib/payments/nowpayments/currencies";
import { useAccount } from "@/lib/hooks/use-account";
import type { DepositStatusResult } from "@/lib/services/types";
import { cn, formatMoney } from "@/lib/utils";

type DepositTab = "deposit" | "withdraw";
type Stage =
  | "form"
  | "confirm"
  | "processing"
  | "waiting"
  | "crypto"
  | "sent"
  | "requested";
type LiveFlow = "instant" | "manual" | "crypto";

type CryptoCheckoutState = {
  paymentId: string;
  payAddress: string;
  payAmount: string;
  payCurrency: string;
  priceUsd: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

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
    id: "bank",
    label: "Bank / Card",
    hint: "Coming soon",
    icon: Banknote,
    disabled: true,
  },
];

const POLL_INTERVAL_MS = 2000;
const POLL_TIMEOUT_MS = 60_000;
const LIVE_MIN_KES = minKesDeposit();
const DEMO_MAX_AMOUNT = 1_000_000;
const TILL_NUMBER = process.env.NEXT_PUBLIC_MPESA_TILL_NUMBER?.trim() ?? "";
const TILL_ACCOUNT_NAME = "Malihub Enterprises";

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
  const [cryptoOptions, setCryptoOptions] =
    useState<CryptoDepositOptions | null>(null);
  const [cryptoOptionsLoading, setCryptoOptionsLoading] = useState(false);
  const [cryptoCurrency, setCryptoCurrency] = useState("");
  const [cryptoCheckout, setCryptoCheckout] =
    useState<CryptoCheckoutState | null>(null);
  const [mpesaMessage, setMpesaMessage] = useState("");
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
      setCryptoCheckout(null);
      setCryptoCurrency("");
      setMpesaMessage("");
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

  useEffect(() => {
    if (!open || mode !== "live") {
      return;
    }
    let cancelled = false;
    setCryptoOptionsLoading(true);
    void getCryptoDepositOptions()
      .then((options) => {
        if (cancelled) return;
        setCryptoOptions(options);
        setCryptoCurrency((current) => {
          if (
            options.enabled &&
            options.currencies.some((item) => item.code === current)
          ) {
            return current;
          }
          return options.enabled ? (options.currencies[0]?.code ?? "") : "";
        });
      })
      .catch(() => {
        if (cancelled) return;
        setCryptoOptions(null);
        setCryptoCurrency("");
      })
      .finally(() => {
        if (!cancelled) setCryptoOptionsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, mode]);

  const liveDeposit = mode === "live" && tab === "deposit";
  const liveWithdraw = mode === "live" && tab === "withdraw";
  const kycBlocked = liveWithdraw && kycStatus !== "approved";
  const liveCrypto = liveDeposit && liveFlow === "crypto";
  const manualDeposit = liveDeposit && liveFlow === "manual";
  const cryptoAvailable = cryptoOptions?.enabled === true;
  const methods = liveDeposit ? liveMethods : demoMethods;
  const cryptoMin = cryptoOptions?.minUsd ?? 5;
  const cryptoMax = cryptoOptions?.maxUsd ?? 10000;
  const selectedCrypto =
    cryptoOptions?.currencies.find((item) => item.code === cryptoCurrency) ??
    null;

  const amountValue = Number.parseFloat(amount);
  const depositMin = liveCrypto
    ? cryptoMin
    : liveDeposit
      ? LIVE_MIN_KES
      : MIN_DEPOSIT_USD;
  const amountCap = liveCrypto
    ? cryptoMax
    : liveDeposit
      ? MAX_DEPOSIT_KES
      : DEMO_MAX_AMOUNT;
  const cryptoAmountValid =
    /^\d+(?:\.\d{1,2})?$/.test(amount.trim()) &&
    Number.isFinite(amountValue) &&
    amountValue >= cryptoMin &&
    amountValue <= cryptoMax;
  const parsedManualMessage =
    manualDeposit && mpesaMessage.trim().length > 0
      ? parseMpesaDepositMessage(mpesaMessage)
      : null;
  const manualAmountValid =
    parsedManualMessage?.ok === true &&
    Number.isInteger(parsedManualMessage.amount) &&
    parsedManualMessage.amount >= LIVE_MIN_KES &&
    parsedManualMessage.amount <= MAX_DEPOSIT_KES;
  const validAmount = manualDeposit
    ? manualAmountValid
    : liveCrypto
      ? cryptoAmountValid
      : Number.isFinite(amountValue) &&
        (tab === "deposit"
          ? amountValue >= depositMin &&
            amountValue <= amountCap &&
            (!liveDeposit || Number.isInteger(amountValue))
          : amountValue > 0 && amountValue <= amountCap);

  const methodLabel =
    tab === "deposit" && liveCrypto
      ? `Crypto (${selectedCrypto?.label ?? "Crypto"})`
      : tab === "deposit" && liveDeposit
        ? manualDeposit
          ? "M-Pesa Till (manual)"
          : "M-Pesa STK Push"
        : methods.find((item) => item.id === method)?.label ?? "Bank transfer";
  const displayAmount = validAmount
    ? liveCrypto
      ? formatMoney(amountValue)
      : liveDeposit
        ? formatKes(amountValue)
        : formatMoney(amountValue)
    : "";

  function reset(nextTab: DepositTab) {
    setTab(nextTab);
    setStage("form");
    setError(null);
    setPhoneError(null);
    setLiveFlow("instant");
    setCryptoCheckout(null);
    setCryptoCurrency("");
    setMpesaMessage("");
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

  function selectLiveFlow(next: "instant" | "manual" | "crypto") {
    if (next === "crypto" && !cryptoAvailable) {
      return;
    }
    const wasCrypto = liveFlow === "crypto";
    setLiveFlow(next);
    setStage("form");
    setError(null);
    setPhoneError(null);
    setReceiptError(null);
    setCryptoCheckout(null);
    pollToken.current += 1;
    if (next === "crypto") {
      const min = cryptoOptions?.minUsd ?? 5;
      const max = cryptoOptions?.maxUsd ?? 10000;
      setAmount(String(Math.min(Math.max(50, min), max)));
      if (!cryptoCurrency) {
        const first = cryptoOptions?.currencies[0]?.code ?? "";
        if (first) setCryptoCurrency(first);
      }
    } else if (wasCrypto) {
      setAmount(String(minKesDeposit()));
    }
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
      if (liveCrypto) {
        setError(
          `Enter a USD amount from $${cryptoMin} to $${cryptoMax} (up to 2 decimal places).`,
        );
      } else if (tab === "deposit") {
        setError(
          liveDeposit
            ? `Enter a whole amount from ${formatKes(LIVE_MIN_KES)} to ${formatKes(MAX_DEPOSIT_KES)}. Minimum deposit is $${MIN_DEPOSIT_USD}.`
            : `Enter an amount from ${formatMoney(MIN_DEPOSIT_USD)} to ${formatMoney(DEMO_MAX_AMOUNT)}.`,
        );
      } else {
        setError(`Enter an amount up to ${formatMoney(DEMO_MAX_AMOUNT)}.`);
      }
      return;
    }
    if (liveCrypto) {
      if (!cryptoAvailable) {
        setError("Crypto deposits are not available right now.");
        return;
      }
      if (!cryptoCurrency || !selectedCrypto) {
        setError("Choose a crypto asset.");
        return;
      }
    }
    if (
      ((liveDeposit && !liveCrypto) || liveWithdraw) &&
      !normalizeKenyanPhone(phone)
    ) {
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

    const parsed = parseMpesaDepositMessage(mpesaMessage);
    if (!parsed.ok) {
      setReceiptError(parsed.error);
      return;
    }
    if (!Number.isInteger(parsed.amount)) {
      setReceiptError("The M-Pesa amount must be a whole number of shillings.");
      return;
    }
    if (parsed.amount < LIVE_MIN_KES || parsed.amount > MAX_DEPOSIT_KES) {
      setReceiptError(
        `The M-Pesa amount must be between ${formatKes(LIVE_MIN_KES)} and ${formatKes(MAX_DEPOSIT_KES)}.`,
      );
      return;
    }

    setManualSubmitting(true);
    try {
      const result = await submitManualDeposit({
        amount: parsed.amount,
        receipt: parsed.receipt,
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
      setSentSummary({ amount: parsed.amount, receipt: parsed.receipt });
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
    if (liveCrypto) {
      await processCryptoDeposit();
      return;
    }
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
              "Add the PAYHERO_* variables and SUPABASE_SERVICE_ROLE_KEY to .env.local, then restart the server.",
          });
        } else if (result.reason === "INVALID_AMOUNT") {
          setError(
            `Enter a whole amount from ${formatKes(LIVE_MIN_KES)} to ${formatKes(MAX_DEPOSIT_KES)}. Minimum deposit is $${MIN_DEPOSIT_USD}.`,
          );
        } else if (result.reason === "PAYHERO_ERROR") {
          toast.error("STK push request could not be completed", {
            description:
              "Check your phone before retrying. If a prompt appears, approve it; your balance updates automatically.",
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

  async function processCryptoDeposit() {
    setStage("processing");
    const amountText = amount.trim();

    try {
      const response = await fetch("/api/payments/nowpayments/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        cache: "no-store",
        body: JSON.stringify({
          amount: amountText,
          payCurrency: cryptoCurrency,
        }),
      });

      let payload: unknown = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }

      if (!response.ok) {
        setStage("form");
        const errorBody =
          isRecord(payload) && isRecord(payload.error) ? payload.error : null;
        const code =
          errorBody && typeof errorBody.code === "string"
            ? errorBody.code
            : "";
        const serverMessage =
          errorBody &&
          typeof errorBody.message === "string" &&
          errorBody.message.length > 0 &&
          errorBody.message.length <= 180
            ? errorBody.message
            : null;
        if (code === "CONFIGURATION_ERROR") {
          setError("Crypto deposits are not configured yet.");
        } else if (code === "RATE_LIMITED") {
          setError("Too many crypto deposit requests. Try again shortly.");
        } else if (code === "UNAUTHORIZED") {
          setError("Sign in to start a crypto deposit.");
        } else if (code === "VALIDATION_ERROR" && serverMessage) {
          setError(serverMessage);
        } else {
          setError("Could not create a crypto deposit. Please try again.");
        }
        return;
      }

      if (!isRecord(payload)) {
        setStage("form");
        setError("Could not create a crypto deposit. Please try again.");
        return;
      }
      const paymentId =
        typeof payload.payment_id === "string" ? payload.payment_id : "";
      const payAddress =
        typeof payload.pay_address === "string" ? payload.pay_address : "";
      const payAmount =
        typeof payload.pay_amount === "string" ? payload.pay_amount : "";
      const payCurrency =
        typeof payload.pay_currency === "string" ? payload.pay_currency : "";
      if (!paymentId || !payAddress || !payAmount || !payCurrency) {
        setStage("form");
        setError("Could not create a crypto deposit. Please try again.");
        return;
      }

      setCryptoCheckout({
        paymentId,
        payAddress,
        payAmount,
        payCurrency,
        priceUsd: amountText,
      });
      setStage("crypto");
      toast.info("Send crypto to the deposit address", {
        description:
          "Your balance updates automatically once the network confirms the payment.",
      });
    } catch {
      setStage("form");
      setError(
        "Could not create a crypto deposit. Check your connection and try again.",
      );
    }
  }

  async function handleCryptoPaid() {
    await refresh().catch(() => undefined);
    const credited = Number(cryptoCheckout?.priceUsd ?? amountValue);
    toast.success("Crypto deposit confirmed", {
      description: `${formatMoney(Number.isFinite(credited) ? credited : 0)} was added to your live balance.`,
    });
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

  const busy =
    stage === "processing" ||
    stage === "waiting" ||
    stage === "crypto" ||
    manualSubmitting;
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
              ? "STK and crypto deposits confirm automatically; manual till/withdrawals need admin confirmation."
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
                  "inline-flex h-9 items-center justify-center gap-1.5 rounded-md text-[12px] font-bold transition-colors",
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

        {liveDeposit && stage !== "sent" && stage !== "crypto" ? (
          <div className="mt-3 grid grid-cols-3 gap-1 rounded-lg border border-line bg-panel-soft p-1">
            {(
              [
                {
                  id: "instant",
                  label: "STK Push",
                  full: "Instant STK Push",
                  icon: Smartphone,
                  soon: false,
                },
                {
                  id: "manual",
                  label: "Manual Till",
                  full: "Manual Till Deposit",
                  icon: Store,
                  soon: false,
                },
                {
                  id: "crypto",
                  label: "Crypto",
                  full: "Crypto deposit",
                  icon: Coins,
                  soon: !cryptoAvailable,
                },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = liveFlow === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => selectLiveFlow(item.id)}
                  aria-pressed={active}
                  disabled={busy || item.soon}
                  title={
                    item.soon
                      ? `${item.full} is coming soon`
                      : item.full
                  }
                  className={cn(
                    "inline-flex h-10 items-center justify-center gap-1.5 rounded-md px-1.5 text-[11px] font-bold transition-colors",
                    active
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground",
                    item.soon && "cursor-not-allowed opacity-55",
                  )}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="flex flex-col items-start leading-tight">
                    {item.label}
                    {item.soon ? (
                      <span className="text-[9px] font-bold opacity-80">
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
            <div className="flex items-center gap-2 font-bold text-amber-200">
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
            <div className="flex items-center gap-2 font-bold text-gain">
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
            <div className="flex items-center gap-2 font-bold text-brand">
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
        ) : stage === "crypto" && cryptoCheckout ? (
          <div className="mt-4">
            <CryptoCheckout
              key={cryptoCheckout.paymentId}
              paymentId={cryptoCheckout.paymentId}
              payAddress={cryptoCheckout.payAddress}
              payAmount={cryptoCheckout.payAmount}
              payCurrency={cryptoCheckout.payCurrency}
              priceUsd={cryptoCheckout.priceUsd}
              onPaid={() => handleCryptoPaid()}
            />
          </div>
        ) : (
          <div className="mt-4 space-y-4">
          {manualDeposit ? (
            <div className="space-y-2 rounded-lg border border-line bg-panel-soft p-3 text-[12px]">
              <div className="flex items-center justify-between gap-3">
                <span className="text-muted-foreground">Till number</span>
                <span className="font-mono font-bold">
                  {TILL_NUMBER || "Not configured"}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-muted-foreground">Account name</span>
                <span className="font-bold">{TILL_ACCOUNT_NAME}</span>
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
                  Paste the full M-Pesa confirmation SMS below. We only use the
                  amount and receipt code.
                </li>
              </ol>
            </div>
          ) : null}
          {manualDeposit ? (
            <div className="space-y-2">
              <Label htmlFor="mpesa-message">M-Pesa confirmation message</Label>
              <textarea
                id="mpesa-message"
                autoComplete="off"
                spellCheck={false}
                rows={4}
                placeholder="Paste the full Safaricom M-Pesa SMS here"
                value={mpesaMessage}
                onChange={(event) => {
                  setMpesaMessage(event.target.value);
                  setReceiptError(null);
                  setError(null);
                }}
                aria-invalid={Boolean(receiptError || error)}
                aria-describedby={
                  receiptError || error ? "mpesa-message-error" : undefined
                }
                disabled={busy}
                className="flex min-h-[104px] w-full resize-y rounded-xl border border-line bg-panel-soft px-3.5 py-2.5 text-sm text-foreground shadow-sm transition-colors placeholder:text-muted-foreground/70 hover:border-line/80 focus-visible:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/25 disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-loss/70 aria-[invalid=true]:focus-visible:ring-loss/20"
              />
              {receiptError || error ? (
                <p
                  id="mpesa-message-error"
                  className="text-xs text-loss"
                  role="alert"
                >
                  {receiptError ?? error}
                </p>
              ) : null}
              {parsedManualMessage ? (
                parsedManualMessage.ok ? (
                  <div className="space-y-1.5 rounded-lg border border-line bg-panel-soft p-3 text-[12px]">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-muted-foreground">
                        Detected amount
                      </span>
                      <span className="font-mono font-bold tabular-nums">
                        {formatKes(parsedManualMessage.amount)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-muted-foreground">
                        Detected receipt code
                      </span>
                      <span className="font-mono font-bold uppercase">
                        {parsedManualMessage.receipt}
                      </span>
                    </div>
                    {manualAmountValid ? (
                      <p className="pt-1 text-[11px] text-muted-foreground">
                        Credits ≈{" "}
                        {formatMoney(usdFromKes(parsedManualMessage.amount))} ·
                        pending admin approval.
                      </p>
                    ) : (
                      <p className="pt-1 text-[11px] text-loss">
                        {Number.isInteger(parsedManualMessage.amount)
                          ? `Amount must be between ${formatKes(LIVE_MIN_KES)} and ${formatKes(MAX_DEPOSIT_KES)}.`
                          : "M-Pesa amount must be a whole number of shillings."}
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="text-[11px] text-loss">
                    {parsedManualMessage.error}
                  </p>
                )
              ) : null}
              <p className="text-[11px] text-muted-foreground">
                Paste the full Safaricom confirmation SMS. We extract only the
                KES amount and receipt code and ignore the rest.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              <Label htmlFor="fund-amount">
                Amount ({liveDeposit && !liveCrypto ? "KES" : "USD"})
              </Label>
              <Input
                id="fund-amount"
                type="number"
                inputMode="decimal"
                min={tab === "deposit" ? String(depositMin) : "1"}
                max={
                  liveCrypto
                    ? String(cryptoMax)
                    : liveDeposit
                      ? "150000"
                      : "1000000"
                }
                step={liveCrypto ? "0.01" : "1"}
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
                  {liveCrypto ? (
                    <>
                      Minimum crypto deposit ${cryptoMin} · maximum $
                      {cryptoMax}. We convert USD to the selected crypto at
                      checkout.
                    </>
                  ) : (
                    <>
                      Minimum deposit{" "}
                      {liveDeposit
                        ? `${formatKes(LIVE_MIN_KES)} (≈ ${formatMoney(MIN_DEPOSIT_USD)})`
                        : formatMoney(MIN_DEPOSIT_USD)}
                      .
                    </>
                  )}
                </p>
              ) : (
                <p className="text-[11px] text-muted-foreground">
                  Available to withdraw {formatMoney(balance)}.
                  {liveWithdraw
                    ? " Requests are paid after admin confirmation."
                    : ""}
                </p>
              )}
              {liveDeposit && !liveCrypto && validAmount ? (
                <p className="text-[11px] text-muted-foreground">
                  Credits ≈ {formatMoney(usdFromKes(amountValue))} to your USD
                  balance.
                </p>
              ) : null}
              {liveCrypto && validAmount ? (
                <p className="text-[11px] text-muted-foreground">
                  Credits {formatMoney(amountValue)} to your USD balance once
                  the exact payment is finished.
                </p>
              ) : null}
            </div>
          )}

          {(liveDeposit && !manualDeposit && !liveCrypto) || liveWithdraw ? (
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

          {liveCrypto ? (
            <div className="space-y-2">
              <p className="text-sm font-bold">Crypto asset</p>
              {cryptoOptionsLoading && !cryptoOptions ? (
                <p className="text-[11px] text-muted-foreground">
                  Loading assets…
                </p>
              ) : (
                <div
                  className="space-y-1.5"
                  role="radiogroup"
                  aria-label="Crypto asset"
                >
                  {(cryptoOptions?.currencies ?? []).map((item) => {
                    const active = cryptoCurrency === item.code;
                    return (
                      <button
                        key={item.code}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => {
                          setCryptoCurrency(item.code);
                          setError(null);
                        }}
                        disabled={busy}
                        className={cn(
                          "flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-left text-[13px] transition-colors",
                          active
                            ? "border-primary/50 bg-primary/[0.07]"
                            : "border-line hover:bg-foreground/[0.025]",
                          busy && "cursor-not-allowed opacity-50",
                        )}
                      >
                        <Coins
                          className={cn(
                            "h-4 w-4",
                            active ? "text-brand" : "text-muted-foreground",
                          )}
                          aria-hidden="true"
                        />
                        <span className="flex-1">
                          <span className="block font-bold">{item.label}</span>
                          <span className="block text-[10px] text-muted-foreground">
                            {item.network}
                          </span>
                        </span>
                        <span className="font-mono text-[10px] uppercase text-muted-foreground">
                          {item.code}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
              <p className="text-[11px] text-muted-foreground">
                Send only the selected asset on its listed network. We credit
                your USD balance after the payment finishes and the exact amount
                matches.
              </p>
            </div>
          ) : manualDeposit || liveWithdraw ? null : (
          <div className="space-y-2">
            <p className="text-sm font-bold">Method</p>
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
                    <span className="flex-1 font-bold">{item.label}</span>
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
                <p className="font-bold">Waiting for M-Pesa confirmation…</p>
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
          {stage === "sent" ||
          stage === "requested" ||
          stage === "crypto" ||
          kycBlocked ? (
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
              disabled={
                busy ||
                !validAmount ||
                (liveCrypto && (!cryptoAvailable || !cryptoCurrency))
              }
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
              ) : liveCrypto ? (
                `Deposit ${displayAmount}`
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
