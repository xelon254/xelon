"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import Link from "next/link";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Banknote,
  CheckCircle2,
  Clock3,
  Coins,
  CreditCard,
  Gift,
  IdCard,
  LoaderCircle,
  Smartphone,
  Store,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { toast } from "sonner";

import {
  getStaticCryptoWalletOptions,
  submitCryptoDeposit,
} from "@/app/actions/crypto-deposits";
import { submitManualDeposit } from "@/app/actions/manual-deposit";
import { checkDepositStatus } from "@/app/actions/mpesa";
import { CryptoWalletPanel } from "@/components/dashboard/crypto-wallet-panel";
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
import {
  normalizeCryptoTransactionHash,
  type StaticCryptoDepositOptions,
} from "@/lib/crypto/static-wallets";
import { useAccount } from "@/lib/hooks/use-account";
import type { DepositStatusResult } from "@/lib/services/types";
import { cn, formatMoney } from "@/lib/utils";

type DepositTab = "deposit" | "withdraw";
type Stage =
  | "form"
  | "confirm"
  | "processing"
  | "waiting"
  | "sent"
  | "requested"
  | "crypto-submitted";
type LiveFlow = "instant" | "manual" | "crypto";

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
const CRYPTO_REVEAL_DELAY_MS = 2000;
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
  const {
    balance,
    bonusBalance,
    firstDepositBonusEligible,
    deposit,
    withdraw,
    mode,
    kycStatus,
    kycReason,
    refresh,
  } = useAccount();
  const [tab, setTab] = useState<DepositTab>(defaultTab);
  const [amount, setAmount] = useState("500");
  const [bonusChoice, setBonusChoice] = useState<boolean | null>(null);
  const [bonusError, setBonusError] = useState<string | null>(null);
  const [method, setMethod] = useState("card");
  const [phone, setPhone] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [stage, setStage] = useState<Stage>("form");
  const [liveFlow, setLiveFlow] = useState<LiveFlow>("instant");
  const [cryptoOptions, setCryptoOptions] =
    useState<StaticCryptoDepositOptions | null>(null);
  const [cryptoOptionsLoading, setCryptoOptionsLoading] = useState(false);
  const [cryptoRevealed, setCryptoRevealed] = useState(false);
  const [cryptoWalletId, setCryptoWalletId] = useState("");
  const [transactionHash, setTransactionHash] = useState("");
  const [txHashError, setTxHashError] = useState<string | null>(null);
  const [cryptoScreenshot, setCryptoScreenshot] = useState<{
    name: string;
    url: string;
  } | null>(null);
  const [screenshotError, setScreenshotError] = useState<string | null>(null);
  const [cryptoSubmitting, setCryptoSubmitting] = useState(false);
  const [cryptoSentSummary, setCryptoSentSummary] = useState<{
    amount: number;
    asset: string;
    network: string;
    txHash: string | null;
    screenshotAttached: boolean;
  } | null>(null);
  const [mpesaMessage, setMpesaMessage] = useState("");
  const [receiptError, setReceiptError] = useState<string | null>(null);
  const [manualSubmitting, setManualSubmitting] = useState(false);
  const [sentSummary, setSentSummary] = useState<{
    amount: number;
    receipt: string;
  } | null>(null);

  // Incremented to abandon an in-flight poll loop (new attempt or unmount).
  const pollToken = useRef(0);
  const cryptoLoadToken = useRef(0);
  const cryptoRevealTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cryptoScreenshotUrlRef = useRef<string | null>(null);
  const cryptoScreenshotInputRef = useRef<HTMLInputElement | null>(null);

  function clearCryptoRevealTimer() {
    if (cryptoRevealTimer.current) {
      clearTimeout(cryptoRevealTimer.current);
      cryptoRevealTimer.current = null;
    }
  }

  function clearCryptoScreenshot() {
    if (cryptoScreenshotUrlRef.current) {
      URL.revokeObjectURL(cryptoScreenshotUrlRef.current);
      cryptoScreenshotUrlRef.current = null;
    }
    setCryptoScreenshot(null);
    setScreenshotError(null);
    if (cryptoScreenshotInputRef.current) {
      cryptoScreenshotInputRef.current.value = "";
    }
  }

  function handleCryptoScreenshotChange(
    event: ChangeEvent<HTMLInputElement>,
  ) {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }
    if (cryptoScreenshotUrlRef.current) {
      URL.revokeObjectURL(cryptoScreenshotUrlRef.current);
      cryptoScreenshotUrlRef.current = null;
    }
    setCryptoScreenshot(null);
    setScreenshotError(null);
    setError(null);

    if (!file.type.startsWith("image/")) {
      event.target.value = "";
      setScreenshotError("Choose an image file to preview your screenshot.");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      event.target.value = "";
      setScreenshotError("Screenshot preview must be 10 MB or smaller.");
      return;
    }

    const url = URL.createObjectURL(file);
    cryptoScreenshotUrlRef.current = url;
    setCryptoScreenshot({ name: file.name, url });
  }

  async function loadCryptoOptions(options?: { silent?: boolean }) {
    const token = ++cryptoLoadToken.current;
    if (!options?.silent) {
      setCryptoOptionsLoading(true);
    }
    try {
      const next = await getStaticCryptoWalletOptions();
      if (cryptoLoadToken.current !== token) {
        return;
      }
      setCryptoOptions(next);
      setCryptoWalletId((current) => {
        if (next.enabled && next.wallets.some((item) => item.id === current)) {
          return current;
        }
        return next.enabled ? (next.wallets[0]?.id ?? "") : "";
      });
    } catch {
      if (cryptoLoadToken.current !== token) {
        return;
      }
      if (!options?.silent) {
        setCryptoOptions(null);
        setCryptoWalletId("");
      }
    } finally {
      if (cryptoLoadToken.current === token && !options?.silent) {
        setCryptoOptionsLoading(false);
      }
    }
  }

  useEffect(() => {
    return () => {
      pollToken.current += 1;
      cryptoLoadToken.current += 1;
      if (cryptoRevealTimer.current) {
        clearTimeout(cryptoRevealTimer.current);
        cryptoRevealTimer.current = null;
      }
      if (cryptoScreenshotUrlRef.current) {
        URL.revokeObjectURL(cryptoScreenshotUrlRef.current);
        cryptoScreenshotUrlRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (open) {
      setTab(defaultTab);
      setStage("form");
      setError(null);
      setPhoneError(null);
      setBonusChoice(null);
      setBonusError(null);
      setLiveFlow("instant");
      setCryptoRevealed(false);
      setCryptoWalletId("");
      setTransactionHash("");
      setTxHashError(null);
      clearCryptoScreenshot();
      setCryptoSubmitting(false);
      setCryptoSentSummary(null);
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
    void refresh().catch(() => undefined);
    void loadCryptoOptions();
    const refreshOnVisible = () => {
      if (document.visibilityState === "visible") {
        void loadCryptoOptions({ silent: true });
      }
    };
    window.addEventListener("focus", refreshOnVisible);
    document.addEventListener("visibilitychange", refreshOnVisible);
    return () => {
      window.removeEventListener("focus", refreshOnVisible);
      document.removeEventListener("visibilitychange", refreshOnVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mode]);

  const liveDeposit = mode === "live" && tab === "deposit";
  const liveWithdraw = mode === "live" && tab === "withdraw";
  const kycBlocked = liveWithdraw && kycStatus !== "approved";
  const liveCrypto = liveDeposit && liveFlow === "crypto";
  const manualDeposit = liveDeposit && liveFlow === "manual";
  const cryptoAvailable =
    cryptoOptions?.enabled === true && cryptoOptions.wallets.length > 0;
  const cryptoPreparing =
    liveCrypto && (!cryptoRevealed || cryptoOptionsLoading);

  useEffect(() => {
    if (!open || liveFlow !== "crypto") {
      clearCryptoRevealTimer();
      setCryptoRevealed(false);
    }
  }, [open, liveFlow]);
  const methods = liveDeposit ? liveMethods : demoMethods;
  const cryptoMin = cryptoOptions?.minUsd ?? 5;
  const cryptoMax = cryptoOptions?.maxUsd ?? 10000;
  const selectedCryptoWallet =
    cryptoOptions?.wallets.find((item) => item.id === cryptoWalletId) ?? null;
  const normalizedTxHash = normalizeCryptoTransactionHash(transactionHash);
  const hasTxHashInput = transactionHash.trim().length > 0;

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

  const withdrawableBalance = Math.max(
    0,
    Math.round(
      (balance - Math.min(Math.max(bonusBalance, 0), Math.max(balance, 0))) * 100,
    ) / 100,
  );
  const liveDepositAmountUsd = manualDeposit
    ? manualAmountValid && parsedManualMessage?.ok
      ? usdFromKes(parsedManualMessage.amount)
      : 0
    : liveCrypto
      ? cryptoAmountValid
        ? amountValue
        : 0
      : liveDeposit && validAmount
        ? usdFromKes(amountValue)
        : 0;
  const estimatedBonusRate = firstDepositBonusEligible
    ? 1
    : bonusChoice === true
      ? 0.5
      : 0;
  const estimatedBonus =
    Math.round(liveDepositAmountUsd * estimatedBonusRate * 100) / 100;
  const needsBonusChoice =
    liveDeposit && !firstDepositBonusEligible && bonusChoice === null;

  const methodLabel =
    tab === "deposit" && liveCrypto
      ? `Crypto (${selectedCryptoWallet ? `${selectedCryptoWallet.asset} · ${selectedCryptoWallet.network}` : "Crypto"})`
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
    clearCryptoRevealTimer();
    setCryptoRevealed(false);
    setTab(nextTab);
    setStage("form");
    setError(null);
    setPhoneError(null);
    setBonusChoice(null);
    setBonusError(null);
    setLiveFlow("instant");
    setTransactionHash("");
    setTxHashError(null);
    clearCryptoScreenshot();
    setCryptoSentSummary(null);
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
    clearCryptoRevealTimer();
    setCryptoRevealed(false);
    setLiveFlow(next);
    setStage("form");
    setError(null);
    setPhoneError(null);
    setBonusError(null);
    setReceiptError(null);
    setTransactionHash("");
    setTxHashError(null);
    clearCryptoScreenshot();
    setCryptoSentSummary(null);
    pollToken.current += 1;
    if (next === "crypto") {
      cryptoRevealTimer.current = setTimeout(() => {
        cryptoRevealTimer.current = null;
        setCryptoRevealed(true);
      }, CRYPTO_REVEAL_DELAY_MS);
      const min = cryptoOptions?.minUsd ?? 5;
      const max = cryptoOptions?.maxUsd ?? 10000;
      setAmount(String(Math.min(Math.max(50, min), max)));
      if (!cryptoWalletId) {
        const first = cryptoOptions?.wallets[0]?.id ?? "";
        if (first) setCryptoWalletId(first);
      }
      void loadCryptoOptions({ silent: true });
    } else if (wasCrypto) {
      setAmount(String(minKesDeposit()));
    }
  }

  function handleSubmit() {
    setError(null);
    setPhoneError(null);
    setReceiptError(null);
    setTxHashError(null);
    setBonusError(null);

    if (kycBlocked) {
      return;
    }

    if (needsBonusChoice) {
      setBonusError("Choose whether to add the 50% bonus before continuing.");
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
      if (!cryptoWalletId || !selectedCryptoWallet) {
        setError("Choose a crypto wallet.");
        return;
      }
      if (hasTxHashInput && !normalizedTxHash) {
        setTxHashError(
          "Transaction hash looks invalid. Check it or leave the field blank.",
        );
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
    if (tab === "withdraw" && amountValue > withdrawableBalance) {
      setError(`You can withdraw up to ${formatMoney(withdrawableBalance)}.`);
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
        bonusOptIn: bonusChoice === true,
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
        setError(`You can withdraw up to ${formatMoney(withdrawableBalance)}.`);
      } else if (result.reason === "INVALID_AMOUNT") {
        setError(
          `Enter a withdrawal amount up to ${formatMoney(withdrawableBalance)}.`,
        );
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
      const result = await deposit(amountValue, {
        phone,
        bonusOptIn: bonusChoice === true,
      });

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
    if (!selectedCryptoWallet) {
      setError("Choose a crypto wallet.");
      return;
    }
    let txHash: string | null = null;
    if (transactionHash.trim()) {
      txHash = normalizeCryptoTransactionHash(transactionHash);
      if (!txHash) {
        setTxHashError(
          "Transaction hash looks invalid. Check it or leave the field blank.",
        );
        return;
      }
    }
    const screenshotAttached = cryptoScreenshot !== null;

    setStage("processing");
    setCryptoSubmitting(true);

    try {
      const result = await submitCryptoDeposit({
        walletId: selectedCryptoWallet.id,
        amountUsd: amountValue,
        txHash,
        screenshotAttached,
        bonusOptIn: bonusChoice === true,
      });

      if (!result.ok) {
        setStage("form");
        if (/transaction hash/i.test(result.error)) {
          setTxHashError(result.error);
        } else {
          if (/no longer available/i.test(result.error)) {
            void loadCryptoOptions({ silent: true });
          }
          setError(result.error);
        }
        return;
      }

      await refresh().catch(() => undefined);
      setCryptoSentSummary({
        amount: amountValue,
        asset: selectedCryptoWallet.asset,
        network: selectedCryptoWallet.network,
        txHash,
        screenshotAttached,
      });
      clearCryptoScreenshot();
      setStage("crypto-submitted");
      toast.success("Payment reported", {
        description:
          "Your deposit is awaiting admin confirmation and will be credited after approval.",
      });
    } catch {
      setStage("form");
      setError(
        "Could not submit the deposit. Check your connection and try again.",
      );
    } finally {
      setCryptoSubmitting(false);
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
        const creditedAmount = Number.isFinite(status.creditedAmount)
          ? status.creditedAmount
          : usdFromKes(polledAmount);
        toast.success(`Deposit of ${formatKes(polledAmount)} confirmed`, {
          description: `Credited ${formatMoney(creditedAmount)}${
            status.bonusAmount > 0
              ? ` (includes ${formatMoney(status.bonusAmount)} locked bonus)`
              : ""
          }${status.receipt ? ` · M-Pesa receipt ${status.receipt}` : ""}.`,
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
    manualSubmitting ||
    cryptoSubmitting;
  const processing = stage === "processing" || manualSubmitting || cryptoSubmitting;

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
              ? "STK Push confirms automatically; manual till, crypto, and withdrawals need admin approval."
              : "movements update your account instantly."}
            {mode === "live" && bonusBalance > 0 ? (
              <span className="mt-1 block">
                Locked bonus {formatMoney(bonusBalance)} · Withdrawable{" "}
                {formatMoney(withdrawableBalance)}
              </span>
            ) : null}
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

        {liveDeposit && stage !== "sent" && stage !== "crypto-submitted" ? (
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
            {firstDepositBonusEligible ? (
              <p className="text-[11px] text-gain">
                100% first-deposit bonus
                {estimatedBonus > 0
                  ? ` (${formatMoney(estimatedBonus)})`
                  : ""}{" "}
                is added automatically on approval. Bonus credit is locked and
                cannot be withdrawn.
              </p>
            ) : bonusChoice === true ? (
              <p className="text-[11px] text-gain">
                50% bonus
                {estimatedBonus > 0 ? ` (${formatMoney(estimatedBonus)})` : ""}{" "}
                is added on approval. Bonus credit is locked and cannot be
                withdrawn.
              </p>
            ) : null}
          </div>
        ) : stage === "crypto-submitted" ? (
          <div
            className="mt-4 space-y-3 rounded-lg border border-gain/30 bg-gain/[0.06] p-4 text-[13px]"
            role="status"
          >
            <div className="flex items-center gap-2 font-bold text-gain">
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              Payment reported — awaiting confirmation
            </div>
            <p className="text-muted-foreground">
              Your crypto deposit is awaiting admin confirmation. Your USD
              balance updates once an admin approves it.
            </p>
            {cryptoSentSummary ? (
              <p className="break-all font-mono text-[12px] text-muted-foreground">
                {formatMoney(cryptoSentSummary.amount)} ·{" "}
                {cryptoSentSummary.asset} · {cryptoSentSummary.network}
                {cryptoSentSummary.txHash ? (
                  <>
                    {" "}
                    · tx {cryptoSentSummary.txHash.slice(0, 14)}…
                    {cryptoSentSummary.txHash.slice(-8)}
                  </>
                ) : (
                  " · no tx hash"
                )}
              </p>
            ) : null}
            {cryptoSentSummary?.screenshotAttached ? (
              <p className="text-[11px] text-muted-foreground">
                Screenshot added for faster confirmation. It stayed on your
                device and was not uploaded — keep it handy if the admin asks
                for it.
              </p>
            ) : null}
            <p className="text-[11px] text-muted-foreground">
              Your balance updates only after an admin approves the deposit.
            </p>
            {firstDepositBonusEligible ? (
              <p className="text-[11px] text-gain">
                100% first-deposit bonus
                {estimatedBonus > 0
                  ? ` (${formatMoney(estimatedBonus)})`
                  : ""}{" "}
                is added automatically on approval. Bonus credit is locked and
                cannot be withdrawn.
              </p>
            ) : bonusChoice === true ? (
              <p className="text-[11px] text-gain">
                50% bonus
                {estimatedBonus > 0 ? ` (${formatMoney(estimatedBonus)})` : ""}{" "}
                is added on approval. Bonus credit is locked and cannot be
                withdrawn.
              </p>
            ) : null}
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
                {liveCrypto
                  ? "Amount sent (USD)"
                  : `Amount (${liveDeposit ? "KES" : "USD"})`}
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
                      Enter the USD value you sent. Minimum ${cryptoMin} ·
                      maximum ${cryptoMax}.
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
                  Available to withdraw {formatMoney(withdrawableBalance)}.
                  {liveWithdraw && bonusBalance > 0
                    ? ` Bonus credit ${formatMoney(bonusBalance)} is locked and cannot be withdrawn.`
                    : ""}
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
                  Requested credit {formatMoney(amountValue)}. Your balance
                  updates after an admin confirms your payment.
                </p>
              ) : null}
            </div>
          )}

          {liveDeposit ? (
            <div
              className={cn(
                "space-y-2 rounded-lg border p-3 text-[12px]",
                firstDepositBonusEligible
                  ? "border-gain/30 bg-gain/[0.05]"
                  : "border-primary/20 bg-primary/[0.04]",
              )}
              role="group"
              aria-label="Deposit bonus"
            >
              {firstDepositBonusEligible ? (
                <>
                  <p className="flex items-center gap-1.5 font-bold text-gain">
                    <Gift className="h-4 w-4" aria-hidden="true" />
                    100% first-deposit bonus
                  </p>
                  <p className="leading-relaxed text-muted-foreground">
                    Your first approved deposit gets an automatic 100% bonus.
                    {estimatedBonus > 0
                      ? ` Deposit ${formatMoney(liveDepositAmountUsd)} → credited ${formatMoney(liveDepositAmountUsd + estimatedBonus)} (includes ${formatMoney(estimatedBonus)} bonus).`
                      : ""}
                  </p>
                  <p className="text-[11px] leading-relaxed text-muted-foreground">
                    Bonus credit is locked: it can be used for margin and
                    trading, but cannot be withdrawn. Only your deposit and
                    trading profits are withdrawable.
                  </p>
                </>
              ) : (
                <>
                  <p className="flex items-center gap-1.5 font-bold">
                    <Gift className="h-4 w-4 text-brand" aria-hidden="true" />
                    Add a 50% deposit bonus?
                  </p>
                  <p className="leading-relaxed text-muted-foreground">
                    Choose before paying. Bonus credit is locked: it can be used
                    for margin and trading, but cannot be withdrawn. Only your
                    deposit and trading profits are withdrawable.
                    {bonusChoice === true && estimatedBonus > 0
                      ? ` Your ${formatMoney(liveDepositAmountUsd)} deposit adds ${formatMoney(estimatedBonus)} bonus credit.`
                      : ""}
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      aria-pressed={bonusChoice === true}
                      onClick={() => {
                        setBonusChoice(true);
                        setBonusError(null);
                        setError(null);
                      }}
                      disabled={busy}
                      className={cn(
                        "rounded-md border px-3 py-2 text-[12px] font-bold transition-colors",
                        bonusChoice === true
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-line bg-panel text-foreground hover:bg-accent/60",
                      )}
                    >
                      Yes, add 50%
                    </button>
                    <button
                      type="button"
                      aria-pressed={bonusChoice === false}
                      onClick={() => {
                        setBonusChoice(false);
                        setBonusError(null);
                        setError(null);
                      }}
                      disabled={busy}
                      className={cn(
                        "rounded-md border px-3 py-2 text-[12px] font-bold transition-colors",
                        bonusChoice === false
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-line bg-panel text-foreground hover:bg-accent/60",
                      )}
                    >
                      No thanks
                    </button>
                  </div>
                  {bonusError ? (
                    <p className="text-xs text-loss" role="alert">
                      {bonusError}
                    </p>
                  ) : null}
                </>
              )}
            </div>
          ) : null}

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
            cryptoPreparing ? (
              <div
                className="flex flex-col items-center gap-2 rounded-lg border border-line bg-panel-soft p-4 text-center"
                role="status"
                aria-live="polite"
              >
                <LoaderCircle
                  className="h-5 w-5 animate-spin text-brand"
                  aria-hidden="true"
                />
                <p className="text-[12px] font-bold">
                  Preparing crypto deposit…
                </p>
                <p className="text-[11px] text-muted-foreground">
                  Loading available wallets and deposit addresses.
                </p>
              </div>
            ) : (
            <div className="space-y-3">
              <div className="space-y-2">
                <p className="text-sm font-bold">Crypto wallet</p>
                {cryptoOptionsLoading && !cryptoOptions ? (
                  <p className="text-[11px] text-muted-foreground">
                    Loading wallets…
                  </p>
                ) : (
                  <div
                    className="space-y-1.5"
                    role="radiogroup"
                    aria-label="Crypto wallet"
                  >
                    {(cryptoOptions?.wallets ?? []).map((item) => {
                      const active = cryptoWalletId === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          onClick={() => {
                            setCryptoWalletId(item.id);
                            setError(null);
                            setTxHashError(null);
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
                            <span className="block font-bold">
                              {item.asset}
                            </span>
                            <span className="block text-[10px] text-muted-foreground">
                              {item.network}
                            </span>
                          </span>
                          <span className="font-mono text-[10px] text-muted-foreground">
                            {item.address.slice(0, 6)}…{item.address.slice(-4)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
                {cryptoOptions && cryptoOptions.wallets.length === 0 ? (
                  <p className="text-[11px] text-muted-foreground">
                    No crypto wallets are configured yet.
                  </p>
                ) : null}
              </div>

              {selectedCryptoWallet ? (
                <CryptoWalletPanel wallet={selectedCryptoWallet} />
              ) : null}

              <div className="space-y-2">
                <Label htmlFor="crypto-tx-hash">
                  Transaction hash{" "}
                  <span className="font-normal text-muted-foreground">
                    (optional)
                  </span>
                </Label>
                <Input
                  id="crypto-tx-hash"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="Paste transaction hash if you have it"
                  value={transactionHash}
                  onChange={(event) => {
                    setTransactionHash(event.target.value);
                    setTxHashError(null);
                    setError(null);
                  }}
                  aria-invalid={Boolean(txHashError)}
                  aria-describedby={
                    txHashError ? "crypto-tx-hash-error" : "crypto-tx-hash-hint"
                  }
                  disabled={busy}
                  className="font-mono text-[12px]"
                />
                {txHashError ? (
                  <p
                    id="crypto-tx-hash-error"
                    className="text-xs text-loss"
                    role="alert"
                  >
                    {txHashError}
                  </p>
                ) : null}
                <p
                  id="crypto-tx-hash-hint"
                  className="text-[11px] text-muted-foreground"
                >
                  Already paid? Leave this blank and tap &ldquo;I have
                  paid&rdquo;. If you have a TxID from your wallet or block
                  explorer, paste it here (64 characters; 0x prefix allowed).
                </p>
              </div>

              <div className="space-y-2 rounded-lg border border-primary/20 bg-primary/[0.04] p-3">
                <Label htmlFor="crypto-screenshot" className="text-[12px]">
                  Payment screenshot{" "}
                  <span className="font-normal text-muted-foreground">
                    (optional)
                  </span>
                </Label>
                <p
                  id="crypto-screenshot-hint"
                  className="text-[11px] text-muted-foreground"
                >
                  Add a screenshot for faster confirmation. It stays on your
                  device for your reference and is not uploaded or stored — the
                  admin only sees that you added one and may ask you to send it.
                </p>
                <input
                  ref={cryptoScreenshotInputRef}
                  id="crypto-screenshot"
                  type="file"
                  accept="image/*"
                  onChange={handleCryptoScreenshotChange}
                  disabled={busy}
                  aria-invalid={Boolean(screenshotError)}
                  aria-describedby={
                    screenshotError
                      ? "crypto-screenshot-error"
                      : "crypto-screenshot-hint"
                  }
                  className="block w-full cursor-pointer rounded-lg border border-line bg-panel-soft px-2.5 py-2 text-[11px] text-muted-foreground file:mr-3 file:cursor-pointer file:rounded-md file:border-0 file:bg-primary file:px-2.5 file:py-1.5 file:text-[11px] file:font-bold file:text-primary-foreground hover:border-line/80 disabled:cursor-not-allowed disabled:opacity-50"
                />
                {screenshotError ? (
                  <p
                    id="crypto-screenshot-error"
                    className="text-xs text-loss"
                    role="alert"
                  >
                    {screenshotError}
                  </p>
                ) : null}
                {cryptoScreenshot ? (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <p
                        className="truncate text-[11px] text-muted-foreground"
                        title={cryptoScreenshot.name}
                      >
                        {cryptoScreenshot.name} · preview only
                      </p>
                      <button
                        type="button"
                        onClick={clearCryptoScreenshot}
                        disabled={busy}
                        className="shrink-0 text-[11px] font-bold text-loss underline-offset-2 hover:underline disabled:opacity-50"
                      >
                        Remove
                      </button>
                    </div>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={cryptoScreenshot.url}
                      alt="Payment screenshot preview"
                      className="max-h-44 w-full rounded-md border border-line bg-black/30 object-contain"
                    />
                  </div>
                ) : null}
              </div>

              <div className="space-y-1 rounded-lg border border-line bg-panel-soft p-3 text-[11px] leading-relaxed text-muted-foreground">
                <p>
                  1. Send{" "}
                  {selectedCryptoWallet
                    ? `${selectedCryptoWallet.asset} on ${selectedCryptoWallet.network}`
                    : "crypto"}{" "}
                  to the address above.
                </p>
                <p>
                  2. Enter the USD value you sent. Transaction hash and
                  screenshot are optional.
                </p>
                <p>
                  3. Tap &ldquo;I have paid&rdquo;. Your deposit stays pending
                  and your balance updates after an admin confirms it.
                </p>
              </div>
            </div>
            )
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
          stage === "crypto-submitted" ||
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
                (liveCrypto &&
                  (cryptoPreparing ||
                    !cryptoAvailable ||
                    !cryptoWalletId ||
                    !selectedCryptoWallet))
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
                "I have paid"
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
