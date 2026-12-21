"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { ShieldAlert, Zap } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAccount } from "@/lib/hooks/use-account";
import { useExecution } from "@/lib/hooks/use-execution";
import {
  LEVERAGE_OPTIONS,
  setLeverage,
  useLeverage,
} from "@/lib/hooks/use-leverage";
import { useMarketData } from "@/lib/hooks/use-market-data";
import type { Quote } from "@/lib/services/types";
import { getInstrument } from "@/lib/mock/markets";
import {
  marginRequired,
  pipValuePerLot,
  quoteToUsd,
} from "@/lib/trading/calc";
import {
  PENDING_ORDER_TYPES,
  isStopLimitType,
  pendingOrderLabel,
  pendingOrderSide,
  validatePendingOrder,
  validateProtection,
} from "@/lib/trading/orders";
import type { PendingOrderType, TradeSide } from "@/lib/trading/types";
import {
  setPendingDraft,
  usePendingDraft,
} from "@/lib/trading/pending-draft";
import {
  setMarketDraft,
  useMarketDraft,
} from "@/lib/trading/market-draft";
import { cn, formatMoney, formatPrice } from "@/lib/utils";

const lotPresets = ["0.01", "0.10", "0.50", "1.00"];

const ONE_CLICK_KEY = "xelon.one-click-trading";

type OrderKind = "market" | PendingOrderType;

type QuickTradeProps = {
  symbol: string;
  quote: Quote;
};

function parseLevel(value: string): number | undefined {
  if (value.trim() === "") {
    return undefined;
  }
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function defaultLevels(
  type: PendingOrderType,
  quote: Quote,
  precision: number,
): { trigger: string; limit: string } {
  const tick = Math.pow(10, -precision);
  const offset = Math.max(quote.ask * 0.0015, tick * 10);
  const round = (value: number) => Number(value.toFixed(precision)).toString();

  switch (type) {
    case "buy_limit":
      return { trigger: round(quote.bid - offset), limit: "" };
    case "sell_limit":
      return { trigger: round(quote.ask + offset), limit: "" };
    case "buy_stop":
      return { trigger: round(quote.ask + offset), limit: "" };
    case "sell_stop":
      return { trigger: round(quote.bid - offset), limit: "" };
    case "buy_stop_limit":
      return {
        trigger: round(quote.ask + offset),
        limit: round(quote.ask),
      };
    case "sell_stop_limit":
      return {
        trigger: round(quote.bid - offset),
        limit: round(quote.bid),
      };
  }
}

export function QuickTrade({ symbol, quote }: QuickTradeProps) {
  const instrument = getInstrument(symbol);
  const { quotes } = useMarketData();
  const { placeOrder, placePendingOrder, mode } = useExecution();
  const account = useAccount();
  const verificationRequired =
    mode === "live" && account.kycStatus !== "approved";
  const leverage = useLeverage();
  const draft = usePendingDraft();
  const marketDraft = useMarketDraft();
  const [orderKind, setOrderKind] = useState<OrderKind>("market");
  const [marketSide, setMarketSide] = useState<TradeSide>("buy");
  const [lots, setLots] = useState("0.10");
  const [stopLoss, setStopLoss] = useState("");
  const [takeProfit, setTakeProfit] = useState("");
  const [trigger, setTrigger] = useState("");
  const [limit, setLimit] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [placing, setPlacing] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [oneClick, setOneClick] = useState(false);
  const [enableOpen, setEnableOpen] = useState(false);
  const previousSymbol = useRef(symbol);
  const appliedMarketRevision = useRef(0);
  const [preview, setPreview] = useState<{
    symbol: string;
    side: TradeSide;
    price: number;
  } | null>(null);

  const isPending = orderKind !== "market";
  const pendingType = isPending ? (orderKind as PendingOrderType) : null;
  const side: TradeSide = pendingType
    ? pendingOrderSide(pendingType)
    : marketSide;

  const lotsValue = Number.parseFloat(lots);
  const validLots = Number.isFinite(lotsValue) && lotsValue > 0;
  const price = side === "buy" ? quote.ask : quote.bid;
  const triggerValue = Number.parseFloat(trigger);
  const limitValue = parseLevel(limit);
  const entryPrice = pendingType
    ? isStopLimitType(pendingType)
      ? limitValue ?? triggerValue
      : triggerValue
    : price;
  const usdRate = quoteToUsd(instrument, quotes);
  const exposure = validLots
    ? lotsValue *
      instrument.contractSize *
      (pendingType ? entryPrice || price : price) *
      usdRate
    : 0;
  const margin = validLots
    ? marginRequired(
        instrument,
        lotsValue,
        pendingType ? entryPrice || price : price,
        leverage,
        quotes,
      )
    : 0;
  const pipValue = pipValuePerLot(instrument) * usdRate;

  const potential = useMemo(
    () => (validLots ? pipValue * lotsValue * 20 : 0),
    [pipValue, lotsValue, validLots],
  );
  const stopLossValue = parseLevel(stopLoss);
  const takeProfitValue = parseLevel(takeProfit);

  useEffect(() => {
    try {
      setOneClick(window.localStorage.getItem(ONE_CLICK_KEY) === "1");
    } catch {
      // Storage is optional; one-click stays off.
    }
  }, []);

  // Keep the chart preview in step with the ticket, and the ticket in step
  // with prices dragged on the chart.
  useEffect(() => {
    if (!pendingType) {
      setPendingDraft(null);
    }
  }, [pendingType]);

  useEffect(() => () => setPendingDraft(null), []);

  useEffect(() => {
    if (!pendingType) {
      return;
    }
    const price = Number.parseFloat(trigger);
    if (!Number.isFinite(price) || price <= 0) {
      setPendingDraft(null);
      return;
    }
    setPendingDraft({
      symbol,
      type: pendingType,
      triggerPrice: price,
      limitPrice: isStopLimitType(pendingType) ? limitValue : undefined,
    });
  }, [pendingType, trigger, limitValue, symbol]);

  useEffect(() => {
    if (
      !pendingType ||
      !draft ||
      draft.symbol !== symbol ||
      draft.type !== pendingType
    ) {
      return;
    }
    const triggerNow = Number.parseFloat(trigger);
    if (
      Number.isFinite(draft.triggerPrice) &&
      Math.abs(draft.triggerPrice - triggerNow) > 1e-9
    ) {
      setTrigger(String(draft.triggerPrice));
    }
    if (isStopLimitType(pendingType) && draft.limitPrice !== undefined) {
      const limitNow =
        limit.trim() === "" ? Number.NaN : Number.parseFloat(limit);
      if (
        !Number.isFinite(limitNow) ||
        Math.abs(draft.limitPrice - limitNow) > 1e-9
      ) {
        setLimit(String(draft.limitPrice));
      }
    }
  }, [draft, pendingType, symbol, trigger, limit]);

  // Publish the market ticket as a chart preview while it is being composed.
  useEffect(() => {
    if (pendingType || !preview || preview.symbol !== symbol) {
      setMarketDraft(null);
      return;
    }
    setMarketDraft({
      symbol,
      side: preview.side,
      price: preview.price,
      stopLoss: parseLevel(stopLoss),
      takeProfit: parseLevel(takeProfit),
    });
  }, [pendingType, preview, symbol, stopLoss, takeProfit]);

  // Chart drags bump the revision; only those write back into the inputs so
  // typing in the ticket never fights the chart.
  useEffect(() => {
    if (
      !marketDraft ||
      !preview ||
      marketDraft.symbol !== symbol ||
      marketDraft.side !== preview.side ||
      marketDraft.revision === 0
    ) {
      appliedMarketRevision.current = 0;
      return;
    }
    if (marketDraft.revision === appliedMarketRevision.current) {
      return;
    }
    appliedMarketRevision.current = marketDraft.revision;
    setStopLoss(
      marketDraft.stopLoss !== undefined ? String(marketDraft.stopLoss) : "",
    );
    setTakeProfit(
      marketDraft.takeProfit !== undefined
        ? String(marketDraft.takeProfit)
        : "",
    );
  }, [marketDraft, preview, symbol]);

  useEffect(() => () => setMarketDraft(null), []);

  useEffect(() => {
    if (previousSymbol.current === symbol) {
      return;
    }
    previousSymbol.current = symbol;
    setPreview(null);
    setStopLoss("");
    setTakeProfit("");
    if (pendingType) {
      const defaults = defaultLevels(pendingType, quote, instrument.precision);
      setTrigger(defaults.trigger);
      setLimit(defaults.limit);
    }
  }, [symbol, pendingType, quote, instrument.precision]);

  const typeLabel = pendingType
    ? pendingOrderLabel(pendingType)
    : marketSide === "buy"
      ? "Buy"
      : "Sell";

  function persistOneClick(next: boolean) {
    setOneClick(next);
    try {
      window.localStorage.setItem(ONE_CLICK_KEY, next ? "1" : "0");
    } catch {
      // In-memory choice still applies for this session.
    }
  }

  function handleOneClickToggle() {
    if (oneClick) {
      persistOneClick(false);
      toast.info("One-click trading off");
      return;
    }
    setEnableOpen(true);
  }

  function handleKindChange(value: OrderKind) {
    setOrderKind(value);
    setFormError(null);
    setPreview(null);
    if (value === "market") {
      setTrigger("");
      setLimit("");
      return;
    }
    const defaults = defaultLevels(value, quote, instrument.precision);
    setTrigger(defaults.trigger);
    setLimit(defaults.limit);
  }

  /**
   * Validates the ticket for the given side and returns the SL/TP levels.
   * Sets the inline form error and returns null when invalid.
   */
  function validatedLevels(orderSide: TradeSide): {
    stopLoss?: number;
    takeProfit?: number;
  } | null {
    if (!Number.isFinite(lotsValue) || lotsValue <= 0) {
      setFormError("Enter a lot size greater than 0.");
      return null;
    }
    if (lotsValue > 50) {
      setFormError("Maximum 50 lots.");
      return null;
    }

    const stopLossValue = parseLevel(stopLoss);
    const takeProfitValue = parseLevel(takeProfit);

    if (pendingType) {
      const priceError = validatePendingOrder(
        pendingType,
        triggerValue,
        isStopLimitType(pendingType) ? limitValue ?? null : null,
        quote,
      );
      if (priceError) {
        setFormError(priceError);
        return null;
      }
    }

    const protectionError = validateProtection(
      orderSide,
      pendingType ? entryPrice || price : orderSide === "buy" ? quote.ask : quote.bid,
      stopLossValue ?? null,
      takeProfitValue ?? null,
    );
    if (protectionError) {
      setFormError(protectionError);
      return null;
    }

    setFormError(null);
    return { stopLoss: stopLossValue, takeProfit: takeProfitValue };
  }

  async function executeMarket(orderSide: TradeSide) {
    if (placing || verificationRequired) {
      return;
    }
    const levels = validatedLevels(orderSide);
    if (!levels) {
      return;
    }
    const execPrice = orderSide === "buy" ? quote.ask : quote.bid;
    setPlacing(true);
    let result: Awaited<ReturnType<typeof placeOrder>>;
    try {
      result = await placeOrder({
        symbol,
        side: orderSide,
        lots: lotsValue,
        price: execPrice,
        ...levels,
        leverage,
      });
    } finally {
      setPlacing(false);
    }

    if (!result.ok) {
      toast.error(result.message ?? "Order could not be placed.");
      return;
    }

    toast.success(
      `${orderSide === "buy" ? "Buy" : "Sell"} ${lotsValue.toFixed(2)} ${symbol} opened @ ${formatPrice(result.position.openPrice, instrument.precision)}`,
      {
        description: `Margin ${formatMoney(margin)} · pip value ${formatMoney(pipValue * lotsValue)}`,
      },
    );
    setPreview(null);
    setStopLoss("");
    setTakeProfit("");
  }

  async function executePending() {
    if (!pendingType || placing || verificationRequired) {
      return;
    }
    const levels = validatedLevels(pendingOrderSide(pendingType));
    if (!levels) {
      return;
    }
    setPlacing(true);
    let result: Awaited<ReturnType<typeof placePendingOrder>>;
    try {
      result = await placePendingOrder({
        symbol,
        type: pendingType,
        lots: lotsValue,
        triggerPrice: triggerValue,
        limitPrice: isStopLimitType(pendingType) ? limitValue : undefined,
        ...levels,
        leverage,
      });
    } finally {
      setPlacing(false);
    }

    if (!result.ok) {
      toast.error(result.message ?? "Order could not be placed.");
      return;
    }

    toast.success(`${pendingOrderLabel(pendingType)} placed`, {
      description: `${lotsValue.toFixed(2)} ${symbol} at ${formatPrice(
        triggerValue,
        instrument.precision,
      )}`,
    });
    setOrderKind("market");
    setTrigger("");
    setLimit("");
    setFormError(null);
  }

  function handleMarketButtonClick(nextSide: TradeSide) {
    if (verificationRequired) {
      return;
    }
    if (nextSide !== marketSide) {
      setStopLoss("");
      setTakeProfit("");
    }
    setMarketSide(nextSide);
    if (pendingType) {
      return;
    }
    if (oneClick) {
      setPreview(null);
      void executeMarket(nextSide);
      return;
    }
    setPreview({
      symbol,
      side: nextSide,
      price: nextSide === "buy" ? quote.ask : quote.bid,
    });
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (verificationRequired) {
      return;
    }

    if (pendingType) {
      if (!validatedLevels(side)) {
        return;
      }
      setConfirmOpen(true);
      return;
    }

    if (oneClick) {
      void executeMarket(side);
      return;
    }

    if (!validatedLevels(side)) {
      return;
    }
    if (!preview) {
      setPreview({
        symbol,
        side,
        price: side === "buy" ? quote.ask : quote.bid,
      });
    }
    setConfirmOpen(true);
  }

  function handleConfirm() {
    setConfirmOpen(false);
    if (pendingType) {
      void executePending();
      return;
    }
    void executeMarket(side);
  }

  return (
    <Card id="quick-trade" className="flex h-full flex-col scroll-mt-24">
      <CardHeader className="flex-row items-start justify-between space-y-0 pb-4">
        <div className="space-y-1">
          <CardTitle>Order ticket</CardTitle>
          <CardDescription className="text-xs">
            {isPending ? `${typeLabel} · ${symbol}` : `Market order · ${symbol}`}
          </CardDescription>
        </div>
        <div className="flex items-center gap-1.5">
          <Badge variant="outline" className="text-[9px]">
            {mode === "live" ? "Live" : "Practice"}
          </Badge>
        </div>
      </CardHeader>

      <CardContent className="flex flex-1 flex-col">
        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          {verificationRequired ? (
            <div className="flex gap-2.5 rounded-lg border border-primary/30 bg-primary/[0.06] px-3 py-2.5">
              <ShieldAlert
                className="mt-0.5 h-4 w-4 shrink-0 text-brand"
                aria-hidden="true"
              />
              <div className="text-[11px] leading-relaxed">
                <p className="font-semibold text-foreground">
                  {account.kycStatus === "pending"
                    ? "Verification under review"
                    : "Verify your identity to trade live"}
                </p>
                <p className="mt-0.5 text-muted-foreground">
                  {account.kycStatus === "pending"
                    ? "Live orders unlock as soon as your National ID is approved. You can still close positions, adjust stops and cancel pending orders."
                    : "Complete National ID verification before opening live positions or placing pending orders. You can still close positions, adjust stops and cancel pending orders."}
                </p>
                <Link
                  href="/dashboard/verification"
                  className="mt-1 inline-flex font-medium text-brand hover:underline"
                >
                  {account.kycStatus === "pending"
                    ? "View verification status"
                    : "Verify now"}
                </Link>
              </div>
            </div>
          ) : null}

          {oneClick ? (
            <div className="flex items-center justify-between gap-3 rounded-lg border border-primary/45 bg-primary/10 px-3 py-2.5">
              <div className="flex items-center gap-2.5">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground shadow-[0_0_18px_rgba(255,207,1,0.5)]">
                  <Zap className="h-4 w-4" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-[12px] font-semibold text-brand">
                    1-click trading active
                  </p>
                  <p className="text-[10px] text-muted-foreground">
                    Buy now / Sell now fill on a single tap.
                  </p>
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleOneClickToggle}
              >
                Disable
              </Button>
            </div>
          ) : (
            <button
              type="button"
              onClick={handleOneClickToggle}
              disabled={verificationRequired}
              className="group flex w-full items-center justify-between gap-3 rounded-lg border border-dashed border-primary/45 bg-primary/[0.05] px-3 py-3 text-left transition-colors hover:border-primary/70 hover:bg-primary/10 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <div className="flex items-center gap-2.5">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-primary/45 bg-primary/10 text-brand">
                  <Zap className="h-4 w-4" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-[12px] font-semibold">
                    Activate 1-click trading
                  </p>
                  <p className="text-[10px] text-muted-foreground">
                    Tap once to fill — no confirmation window.
                  </p>
                </div>
              </div>
              <span className="shrink-0 rounded-md bg-primary px-2.5 py-1 text-[10px] font-semibold text-primary-foreground shadow-[0_4px_14px_-4px_rgba(255,207,1,0.7)] transition-transform group-hover:scale-[1.03]">
                Activate
              </span>
            </button>
          )}

          <div className="flex items-center justify-between gap-3 rounded-lg border border-line bg-panel-soft px-3 py-2.5">
            <div>
              <p className="text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
                Instrument
              </p>
              <p className="mt-0.5 text-[13px] font-medium">{symbol}</p>
            </div>
            <div className="text-right">
              <p className="text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
                Bid / Ask
              </p>
              <p className="mt-0.5 font-mono text-[11px] tabular-nums text-foreground/85">
                {formatPrice(quote.bid, instrument.precision)} /{" "}
                {formatPrice(quote.ask, instrument.precision)}
              </p>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="order-type">Order type</Label>
            <select
              id="order-type"
              value={orderKind}
              onChange={(event) =>
                handleKindChange(event.target.value as OrderKind)
              }
              className="h-10 w-full cursor-pointer rounded-lg border border-input bg-panel px-3 text-[13px] text-foreground outline-none transition-colors focus:border-primary/60 focus:ring-2 focus:ring-ring"
            >
              <option value="market">Market execution</option>
              {PENDING_ORDER_TYPES.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>

          {pendingType ? (
            <div
              className="grid gap-2"
              style={{
                gridTemplateColumns: isStopLimitType(pendingType)
                  ? "1fr 1fr"
                  : "1fr",
              }}
            >
              <div className="space-y-2">
                <Label htmlFor="trigger-price" className="text-xs">
                  {pendingType.includes("stop") ? "Stop price" : "Limit price"}
                </Label>
                <Input
                  id="trigger-price"
                  name="trigger-price"
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min="0"
                  value={trigger}
                  onChange={(event) => setTrigger(event.target.value)}
                  className="font-mono text-xs tabular-nums"
                />
              </div>
              {isStopLimitType(pendingType) ? (
                <div className="space-y-2">
                  <Label htmlFor="limit-price" className="text-xs">
                    Limit price
                  </Label>
                  <Input
                    id="limit-price"
                    name="limit-price"
                    type="number"
                    inputMode="decimal"
                    step="any"
                    min="0"
                    value={limit}
                    onChange={(event) => setLimit(event.target.value)}
                    className="font-mono text-xs tabular-nums"
                  />
                </div>
              ) : null}
            </div>
          ) : (
            <div
              className="grid grid-cols-2 gap-2"
              role="group"
              aria-label="Order side"
            >
              <button
                type="button"
                onClick={() => handleMarketButtonClick("buy")}
                aria-pressed={marketSide === "buy"}
                disabled={verificationRequired}
                className={cn(
                  "h-10 rounded-lg border text-[13px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50",
                  marketSide === "buy"
                    ? "border-primary bg-primary text-primary-foreground shadow-[0_4px_16px_-6px_rgba(255,207,1,0.6)]"
                    : "border-line text-muted-foreground hover:border-line/80 hover:text-foreground",
                )}
              >
                {oneClick ? "Buy now" : "Buy / Long"}
              </button>
              <button
                type="button"
                onClick={() => handleMarketButtonClick("sell")}
                aria-pressed={marketSide === "sell"}
                disabled={verificationRequired}
                className={cn(
                  "h-10 rounded-lg border text-[13px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50",
                  marketSide === "sell"
                    ? "border-loss bg-loss text-background shadow-[0_4px_16px_-6px_rgba(255,90,90,0.55)]"
                    : "border-line text-muted-foreground hover:border-line/80 hover:text-foreground",
                )}
              >
                {oneClick ? "Sell now" : "Sell / Short"}
              </button>
            </div>
          )}

          {pendingType ? (
            <p className="rounded-md border border-[#A78BFA]/30 bg-[#A78BFA]/5 px-2.5 py-2 text-[10px] leading-relaxed text-muted-foreground">
              Drag the purple preview line on the chart to position this order,
              then press Place.
            </p>
          ) : preview ? (
            <p className="rounded-md border border-primary/25 bg-primary/[0.04] px-2.5 py-2 text-[10px] leading-relaxed text-muted-foreground">
              Drag the {preview.side === "buy" ? "buy" : "sell"} line on the
              chart to add a level:{" "}
              {preview.side === "buy" ? "up for TP, down for SL" : "down for TP, up for SL"}.
              Press a stop or target line, then tap the red × to remove it.
            </p>
          ) : null}

          <div className="space-y-2">
            <Label htmlFor="lot-size">Lot size</Label>
            <div className="relative">
              <Input
                id="lot-size"
                name="lot-size"
                type="number"
                inputMode="decimal"
                min="0.01"
                step="0.01"
                value={lots}
                onChange={(event) => {
                  setLots(event.target.value);
                  if (formError) {
                    setFormError(null);
                  }
                }}
                aria-invalid={Boolean(formError)}
                aria-describedby={formError ? "ticket-error" : undefined}
                className="pr-14 font-mono tabular-nums"
              />
              <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[11px] text-muted-foreground">
                lots
              </span>
            </div>
            <div className="flex gap-1.5">
              {lotPresets.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    setLots(preset);
                    setFormError(null);
                  }}
                  className={cn(
                    "rounded-md border px-2 py-1 font-mono text-[10px] transition-colors",
                    lots === preset
                      ? "border-primary/40 bg-primary/10 text-brand"
                      : "border-line text-muted-foreground hover:text-foreground",
                  )}
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="leverage">Leverage</Label>
            <select
              id="leverage"
              value={leverage}
              onChange={(event) => setLeverage(Number(event.target.value))}
              className="h-10 w-full cursor-pointer rounded-lg border border-input bg-panel px-3 font-mono text-[13px] tabular-nums text-foreground outline-none transition-colors focus:border-primary/60 focus:ring-2 focus:ring-ring"
            >
              {LEVERAGE_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  1:{option}
                </option>
              ))}
            </select>
            <p className="text-[10px] text-muted-foreground/60">
              Higher leverage lowers the margin required but magnifies gains and
              losses.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-2">
              <Label htmlFor="stop-loss" className="text-xs">
                Stop loss
              </Label>
              <Input
                id="stop-loss"
                name="stop-loss"
                type="number"
                inputMode="decimal"
                step="any"
                min="0"
                placeholder="Optional"
                value={stopLoss}
                onChange={(event) => setStopLoss(event.target.value)}
                className="font-mono text-xs tabular-nums"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="take-profit" className="text-xs">
                Take profit
              </Label>
              <Input
                id="take-profit"
                name="take-profit"
                type="number"
                inputMode="decimal"
                step="any"
                min="0"
                placeholder="Optional"
                value={takeProfit}
                onChange={(event) => setTakeProfit(event.target.value)}
                className="font-mono text-xs tabular-nums"
              />
            </div>
          </div>

          <dl className="space-y-1.5 rounded-lg border border-line/80 bg-panel-soft/60 p-3 text-[11px]">
            {pendingType ? (
              <div className="flex items-center justify-between gap-3">
                <dt className="text-muted-foreground">
                  {isStopLimitType(pendingType) ? "Stop / limit" : "Entry"}
                </dt>
                <dd className="font-mono tabular-nums text-foreground/90">
                  {isStopLimitType(pendingType)
                    ? `${trigger || "—"} / ${limit || "—"}`
                    : trigger || "—"}
                </dd>
              </div>
            ) : null}
            <div className="flex items-center justify-between gap-3">
              <dt className="text-muted-foreground">Est. notional</dt>
              <dd className="font-mono tabular-nums text-foreground/90">
                {formatMoney(exposure)}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-muted-foreground">
                Est. margin (1:{leverage})
              </dt>
              <dd className="font-mono tabular-nums text-foreground/90">
                {formatMoney(margin)}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-muted-foreground">Pip value</dt>
              <dd className="font-mono tabular-nums text-foreground/90">
                {formatMoney(validLots ? pipValue * lotsValue : pipValue)}
              </dd>
            </div>
          </dl>

          {formError ? (
            <p id="ticket-error" className="text-xs text-loss" role="alert">
              {formError}
            </p>
          ) : null}

          <Button
            type="submit"
            variant={side === "buy" ? "default" : "destructive"}
            className="h-10 w-full"
            disabled={verificationRequired || placing}
          >
            {pendingType
              ? `Place ${typeLabel}`
              : oneClick
                ? `${side === "buy" ? "Buy" : "Sell"} now · ${validLots ? lotsValue.toFixed(2) : "0.00"} ${symbol}`
                : `${side === "buy" ? "Buy" : "Sell"} ${
                    validLots ? lotsValue.toFixed(2) : "0.00"
                  } ${symbol}`}
          </Button>

          <p className="text-center text-[10px] leading-relaxed text-muted-foreground/60">
            {pendingType
              ? "Preview first, drag to adjust, then place."
              : oneClick
                ? "One-click trading · market orders fill on a single tap."
                : "Order ticket — market orders fill at the current price."}
          </p>
        </form>
      </CardContent>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={
          pendingType
            ? `Confirm ${typeLabel}`
            : `Confirm ${side.toUpperCase()} order`
        }
        confirmLabel={
          pendingType
            ? `Place ${typeLabel}`
            : `${side === "buy" ? "Buy" : "Sell"} ${lotsValue.toFixed(2)} ${symbol}`
        }
        destructive={side === "sell"}
        onConfirm={handleConfirm}
        description={
          <div className="mt-2">
            <dl className="space-y-2 rounded-lg border border-line bg-panel-soft p-3 text-[12px]">
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Symbol</dt>
                <dd className="font-mono font-medium">{symbol}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Type</dt>
                <dd className={side === "buy" ? "text-brand" : "text-loss"}>
                  {pendingType
                    ? typeLabel
                    : side === "buy"
                      ? "Buy / Long"
                      : "Sell / Short"}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Lot size</dt>
                <dd className="font-mono">{lotsValue.toFixed(2)}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">
                  {pendingType ? "Trigger" : "Price"}
                </dt>
                <dd className="font-mono">
                  {formatPrice(
                    pendingType ? triggerValue : price,
                    instrument.precision,
                  )}
                </dd>
              </div>
              {pendingType && isStopLimitType(pendingType) ? (
                <div className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">Limit</dt>
                  <dd className="font-mono">
                    {limitValue
                      ? formatPrice(limitValue, instrument.precision)
                      : "—"}
                  </dd>
                </div>
              ) : null}
              {!pendingType ? (
                <>
                  <div className="flex justify-between gap-4">
                    <dt className="text-muted-foreground">Stop loss</dt>
                    <dd className="font-mono">
                      {stopLossValue !== undefined
                        ? formatPrice(stopLossValue, instrument.precision)
                        : "None"}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-muted-foreground">Take profit</dt>
                    <dd className="font-mono">
                      {takeProfitValue !== undefined
                        ? formatPrice(takeProfitValue, instrument.precision)
                        : "None"}
                    </dd>
                  </div>
                </>
              ) : null}
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Pip value</dt>
                <dd className="font-mono">
                  {formatMoney(validLots ? pipValue * lotsValue : pipValue)}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Est. margin</dt>
                <dd className="font-mono">{formatMoney(margin)}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">P/L on +20 pips</dt>
                <dd className="font-mono text-brand">
                  {formatMoney(potential)}
                </dd>
              </div>
            </dl>
          </div>
        }
      />

      <ConfirmDialog
        open={enableOpen}
        onOpenChange={setEnableOpen}
        title="Enable one-click trading?"
        confirmLabel="Enable one-click"
        onConfirm={() => {
          setEnableOpen(false);
          persistOneClick(true);
          toast.success("One-click trading on", {
            description: "Market orders will fill instantly on a single tap.",
          });
        }}
        description={
          <div className="mt-2 space-y-2 text-[12px] leading-relaxed">
            <p>
              Market orders will execute immediately at the current price with
              no confirmation step — just like MT5. Pending orders still open a
              confirmation window.
            </p>
            <p className="text-muted-foreground">
              Leveraged trading is high risk. You can lose more than your
              deposit. This warning is shown once — after that, market orders
              execute on a single tap.
            </p>
          </div>
        }
      />
    </Card>
  );
}
