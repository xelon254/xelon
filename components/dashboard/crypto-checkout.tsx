"use client";

import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import {
  Check,
  CheckCircle2,
  Clock3,
  Copy,
  LoaderCircle,
  ShieldAlert,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { describeCryptoCurrency } from "@/lib/payments/nowpayments/currencies";
import type { CryptoOrderStatusView } from "@/lib/payments/nowpayments/types";
import { cn, formatMoney } from "@/lib/utils";

const POLL_INTERVAL_MS = 4000;
const FIRST_POLL_DELAY_MS = 2000;
const TERMINAL_STATUSES = new Set([
  "paid",
  "review",
  "partially_paid",
  "failed",
  "expired",
  "refunded",
  "cancelled",
]);

type CryptoCheckoutProps = {
  paymentId: string;
  payAddress: string;
  payAmount: string;
  payCurrency: string;
  priceUsd: string;
  onPaid: (view: CryptoOrderStatusView) => void | Promise<void>;
};

function formatRemaining(ms: number): string {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function reviewReasonText(reason: string | null): string {
  if (!reason) {
    return "This payment needs a manual review before funds can be credited.";
  }
  if (reason === "underpayment") {
    return "We received less than the expected amount. No funds were credited automatically.";
  }
  if (reason === "amount_mismatch") {
    return "The amount received did not match this order. No funds were credited automatically.";
  }
  if (reason === "request_mismatch") {
    return "The payment details did not match this order. No funds were credited automatically.";
  }
  if (reason === "wrong_asset") {
    return "The asset or network did not match this order. No funds were credited automatically.";
  }
  return "This payment needs a manual review before funds can be credited.";
}

export function CryptoCheckout({
  paymentId,
  payAddress,
  payAmount,
  payCurrency,
  priceUsd,
  onPaid,
}: CryptoCheckoutProps) {
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [view, setView] = useState<CryptoOrderStatusView | null>(null);
  const [pollError, setPollError] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const paidNotified = useRef(false);
  const onPaidRef = useRef(onPaid);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    onPaidRef.current = onPaid;
  }, [onPaid]);

  useEffect(() => {
    paidNotified.current = false;
    setView(null);
    setPollError(false);
    setCopied(false);
  }, [paymentId]);

  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(payAddress, {
      width: 224,
      margin: 1,
      errorCorrectionLevel: "M",
      color: { dark: "#000000", light: "#ffffff" },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [payAddress]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    return () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    };
  }, []);

  const status = view?.status ?? "pending";
  const terminal = TERMINAL_STATUSES.has(status);

  useEffect(() => {
    if (terminal) return;
    let stopped = false;
    let pollTimer: ReturnType<typeof setTimeout> | null = null;
    let controller: AbortController | null = null;

    async function poll() {
      controller = new AbortController();
      try {
        const response = await fetch(
          `/api/payments/nowpayments/${encodeURIComponent(paymentId)}/status`,
          {
            method: "GET",
            credentials: "same-origin",
            cache: "no-store",
            signal: controller.signal,
          },
        );
        if (!response.ok) {
          if (!stopped) setPollError(true);
        } else {
          const data = (await response.json()) as CryptoOrderStatusView;
          if (!stopped) {
            setView(data);
            setPollError(false);
            if (TERMINAL_STATUSES.has(data.status)) {
              return;
            }
          }
        }
      } catch (error) {
        if (
          !stopped &&
          !(error instanceof DOMException && error.name === "AbortError")
        ) {
          setPollError(true);
        }
      }
      if (!stopped) {
        pollTimer = setTimeout(poll, POLL_INTERVAL_MS);
      }
    }

    pollTimer = setTimeout(poll, FIRST_POLL_DELAY_MS);
    return () => {
      stopped = true;
      if (pollTimer) clearTimeout(pollTimer);
      controller?.abort();
    };
  }, [paymentId, terminal]);

  useEffect(() => {
    if (view?.status === "paid" && !paidNotified.current) {
      paidNotified.current = true;
      void onPaidRef.current(view);
    }
  }, [view]);

  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(payAddress);
      setCopied(true);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  const meta = describeCryptoCurrency(view?.payCurrency ?? payCurrency);
  const expectedAmount =
    view?.expectedAmount ?? payAmount;
  const priceLabel = formatMoney(Number(view?.priceAmount ?? priceUsd));
  const validUntilMs = view?.validUntil ? Date.parse(view.validUntil) : NaN;
  const hasCountdown = Number.isFinite(validUntilMs);
  const remainingMs = hasCountdown ? validUntilMs - now : null;
  const expired = remainingMs !== null && remainingMs <= 0;

  return (
    <div className="space-y-3" aria-live="polite">
      <div className="flex flex-col items-center gap-3 rounded-lg border border-line bg-panel-soft p-4">
        <div className="flex w-full items-center justify-between gap-2">
          <div>
            <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
              Send exactly
            </p>
            <p className="font-mono text-lg font-bold tabular-nums">
              {expectedAmount} {meta.label}
            </p>
            <p className="text-[11px] text-muted-foreground">
              {meta.network} · {priceLabel}
            </p>
          </div>
          {hasCountdown && !terminal ? (
            <div
              className={cn(
                "flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-bold tabular-nums",
                expired
                  ? "border-loss/30 bg-loss/[0.06] text-loss"
                  : "border-line text-muted-foreground",
              )}
            >
              <Clock3 className="h-3.5 w-3.5" aria-hidden="true" />
              {expired ? "Expired" : formatRemaining(remainingMs ?? 0)}
            </div>
          ) : null}
        </div>

        <div className="rounded-lg bg-white p-2">
          {qrDataUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={qrDataUrl}
              alt={`QR code for ${meta.label} deposit address`}
              width={224}
              height={224}
              className="block h-[200px] w-[200px] sm:h-[224px] sm:w-[224px]"
            />
          ) : (
            <div className="grid h-[200px] w-[200px] place-items-center text-[11px] text-slate-500 sm:h-[224px] sm:w-[224px]">
              Generating QR…
            </div>
          )}
        </div>

        <div className="w-full space-y-1.5">
          <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
            {meta.label} address · {meta.network}
          </p>
          <div className="flex items-start gap-2 rounded-md border border-line bg-background p-2">
            <code className="min-w-0 flex-1 break-all font-mono text-[11px] leading-relaxed">
              {payAddress}
            </code>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={copyAddress}
              aria-label="Copy deposit address"
              className="shrink-0"
            >
              {copied ? (
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
        </div>

        <p className="w-full text-[11px] leading-relaxed text-muted-foreground">
          Send only {meta.label} on {meta.network} to this address. Sending a
          different asset or network, or a different amount, delays crediting
          and needs manual review.
        </p>
      </div>

      {status === "paid" ? (
        <div
          className="flex items-start gap-2 rounded-lg border border-gain/30 bg-gain/[0.06] p-3 text-[12px]"
          role="status"
        >
          <CheckCircle2
            className="mt-0.5 h-4 w-4 shrink-0 text-gain"
            aria-hidden="true"
          />
          <div>
            <p className="font-bold text-gain">Payment confirmed</p>
            <p className="text-muted-foreground">
              {priceLabel} was credited to your live balance.
            </p>
          </div>
        </div>
      ) : status === "review" || status === "partially_paid" ? (
        <div
          className="flex items-start gap-2 rounded-lg border border-amber-400/25 bg-amber-400/[0.06] p-3 text-[12px]"
          role="status"
        >
          <ShieldAlert
            className="mt-0.5 h-4 w-4 shrink-0 text-amber-300"
            aria-hidden="true"
          />
          <div>
            <p className="font-bold text-amber-200">
              {status === "partially_paid"
                ? "Partial payment received"
                : "Payment under review"}
            </p>
            <p className="text-muted-foreground">
              {reviewReasonText(view?.reason ?? null)}
              {view?.actuallyPaid
                ? ` Received ${view.actuallyPaid} ${meta.label}.`
                : ""}
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              Contact support with payment ID {paymentId}.
            </p>
          </div>
        </div>
      ) : status === "failed" ||
        status === "expired" ||
        status === "refunded" ||
        status === "cancelled" ? (
        <div
          className="flex items-start gap-2 rounded-lg border border-loss/30 bg-loss/[0.06] p-3 text-[12px]"
          role="status"
        >
          <ShieldAlert
            className="mt-0.5 h-4 w-4 shrink-0 text-loss"
            aria-hidden="true"
          />
          <div>
            <p className="font-bold text-loss">
              {status === "expired"
                ? "Payment window expired"
                : status === "refunded"
                  ? "Payment refunded"
                  : status === "cancelled"
                    ? "Payment cancelled"
                    : "Payment failed"}
            </p>
            <p className="text-muted-foreground">
              {status === "expired"
                ? "No completed payment was received for this address. Start a new deposit if you still want to fund your account."
                : "This payment did not complete and was not credited. Start a new deposit or contact support."}
            </p>
          </div>
        </div>
      ) : (
        <div className="flex items-start gap-3 rounded-lg border border-primary/30 bg-primary/[0.06] p-3 text-[12px]">
          <LoaderCircle
            className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-brand"
            aria-hidden="true"
          />
          <div>
            <p className="font-bold">
              {status === "pending" && !view?.providerStatus
                ? "Waiting for your payment…"
                : view?.providerStatus === "confirmed" ||
                    view?.providerStatus === "sending"
                  ? "Payment detected — finalizing…"
                  : "Waiting for network confirmation…"}
            </p>
            <p className="text-muted-foreground">
              {pollError
                ? "Connection issue while checking status — retrying automatically."
                : expired
                  ? "The address window has passed. Waiting for the final network status."
                  : "Your balance updates automatically once the payment is finished and verified."}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
