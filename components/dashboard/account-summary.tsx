"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Info, Plus, TriangleAlert } from "lucide-react";
import { toast } from "sonner";

import { DepositModal } from "@/components/dashboard/deposit-modal";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Tooltip } from "@/components/ui/tooltip";
import { useAccount } from "@/lib/hooks/use-account";
import {
  useLeverage,
  LEVERAGE_OPTIONS,
  formatLeverage,
  setLeverage,
} from "@/lib/hooks/use-leverage";
import { useMarketData } from "@/lib/hooks/use-market-data";
import { getInstrument } from "@/lib/mock/markets";
import { marginRequired, positionPnl, quoteToUsd } from "@/lib/trading/calc";
import { useFlash } from "@/lib/hooks/use-flash";
import { formatKes, kesFromUsd } from "@/lib/currency";
import { cn, formatMoney, formatSignedPercent } from "@/lib/utils";

function Metric({
  label,
  value,
  hint,
  info,
  valueClassName,
}: {
  label: string;
  value: string;
  hint: string;
  info: string;
  valueClassName?: string;
}) {
  return (
    <div className="flex flex-col justify-center gap-1.5 bg-panel p-4 sm:p-5">
      <Tooltip content={info}>
        <span
          tabIndex={0}
          className="inline-flex w-fit items-center gap-1 rounded text-[10px] uppercase tracking-[0.14em] text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {label}
          <Info className="h-3 w-3 opacity-60" aria-hidden="true" />
        </span>
      </Tooltip>
      <p
        className={`font-mono text-xl font-bold tabular-nums text-foreground ${valueClassName ?? ""}`}
      >
        {value}
      </p>
      <p className="text-[10px] text-muted-foreground">{hint}</p>
    </div>
  );
}

export function AccountSummary() {
  const { quotes } = useMarketData();
  const {
    balance,
    bonusBalance,
    positions,
    closedPositions,
    mode,
  } = useAccount();
  const leverage = useLeverage();
  const [depositOpen, setDepositOpen] = useState(false);
  const flash = useFlash(balance);
  const lowMarginToastShown = useRef(false);

  const floating = positions.reduce((total, position) => {
    const quote = quotes[position.symbol];
    const instrument = getInstrument(position.symbol);
    if (!quote) {
      return total;
    }
    const price = position.side === "buy" ? quote.bid : quote.ask;
    return (
      total +
      positionPnl(
        position,
        price,
        instrument.contractSize,
        quoteToUsd(instrument, quotes),
      )
    );
  }, 0);

  const usedMargin = positions.reduce((total, position) => {
    if (
      typeof position.usedMargin === "number" &&
      Number.isFinite(position.usedMargin) &&
      position.usedMargin >= 0
    ) {
      return total + position.usedMargin;
    }
    const instrument = getInstrument(position.symbol);
    return (
      total +
      marginRequired(
        instrument,
        position.lots,
        position.openPrice,
        leverage,
        quotes,
      )
    );
  }, 0);

  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const realizedToday = closedPositions
    .filter((position) => position.closedAt >= startOfDay.getTime())
    .reduce((total, position) => total + position.realizedPnl, 0);

  const equity = balance + floating;
  const freeMargin = equity - usedMargin;
  const marginLevel = usedMargin > 0 ? (equity / usedMargin) * 100 : null;
  const withdrawableBalance = Math.max(
    0,
    Math.round(
      (balance - Math.min(Math.max(bonusBalance, 0), Math.max(balance, 0))) * 100,
    ) / 100,
  );
  const lowMargin =
    mode === "live" &&
    marginLevel !== null &&
    marginLevel <= 100 &&
    positions.length > 0;
  const dayPnl = floating + realizedToday;
  const previousEquity = equity - dayPnl;
  const dayPnlPct = previousEquity === 0 ? 0 : (dayPnl / previousEquity) * 100;
  const positive = dayPnl >= 0;

  useEffect(() => {
    if (!lowMargin) {
      lowMarginToastShown.current = false;
      return;
    }
    if (!lowMarginToastShown.current) {
      lowMarginToastShown.current = true;
      toast.warning("Low margin warning", {
        id: "low-margin-warning",
        description:
          "Your margin level is at or below 100%. Add funds or close positions. If equity reaches $0.00, all open trades are closed automatically.",
      });
    }
  }, [lowMargin]);

  return (
    <>
      {lowMargin ? (
        <div
          role="alert"
          className="mb-3 flex items-start gap-3 rounded-xl border border-loss/35 bg-loss/[0.08] px-4 py-3 text-[12px]"
        >
          <TriangleAlert
            className="mt-0.5 h-4 w-4 shrink-0 text-loss"
            aria-hidden="true"
          />
          <div>
            <p className="font-bold text-loss">
              Low margin — margin level {marginLevel?.toFixed(2)}%
            </p>
            <p className="mt-0.5 text-muted-foreground">
              Add funds or close positions to restore margin. If equity reaches
              $0.00, all open trades are closed automatically.
            </p>
          </div>
        </div>
      ) : null}
      <Card className="overflow-hidden">
        <div className="lg:grid lg:grid-cols-[1.45fr_repeat(4,1fr)] lg:divide-x lg:divide-line/70">
          <div className="relative bg-[radial-gradient(ellipse_at_top_left,rgba(255,207,1,0.09),transparent_65%)] p-5">
            <div className="flex items-center justify-between gap-3">
              <p className="text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                Total balance
              </p>
              <div className="flex items-center gap-1.5">
                <Badge variant="outline" className="font-mono text-[9px]">
                  USD
                </Badge>
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-line bg-panel px-2 py-1">
                  <span className="text-[9px] uppercase tracking-[0.12em] text-muted-foreground">
                    Leverage
                  </span>
                  <select
                    aria-label="Account leverage"
                    value={leverage}
                    onChange={(event) => setLeverage(Number(event.target.value))}
                    className="cursor-pointer bg-transparent font-mono text-[10px] tabular-nums text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {LEVERAGE_OPTIONS.map((option) => (
                      <option
                        key={option}
                        value={option}
                        className="bg-panel text-foreground"
                      >
                        {formatLeverage(option)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setDepositOpen(true)}
              className={cn(
                "mt-3 block rounded-md font-mono text-[30px] font-bold leading-none tracking-tight tabular-nums transition-colors hover:text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-[32px]",
                flash === "flash-up" && "animate-flash-up",
                flash === "flash-down" && "animate-flash-down",
              )}
              aria-label="Manage funds"
            >
              {formatMoney(balance)}
            </button>
            <p className="mt-1.5 text-[12px] text-muted-foreground">
              ≈ {formatKes(kesFromUsd(balance))}
            </p>
            {mode === "live" && bonusBalance > 0 ? (
              <p className="mt-1 text-[11px] text-muted-foreground">
                Locked bonus {formatMoney(bonusBalance)} · Withdrawable{" "}
                {formatMoney(withdrawableBalance)}
              </p>
            ) : null}
            <p className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
              <span
                className={cn(
                  "inline-flex items-center gap-0.5 font-bold",
                  positive ? "text-profit" : "text-loss",
                )}
              >
                <ArrowUpRight
                  className={cn("h-3 w-3", !positive && "rotate-90")}
                  aria-hidden="true"
                />
                {formatMoney(dayPnl)} ({formatSignedPercent(dayPnlPct)})
              </span>
              <span className="text-muted-foreground">today</span>
            </p>

            <div className="mt-5 flex flex-wrap items-center gap-2">
              <Button size="sm" onClick={() => setDepositOpen(true)}>
                <Plus aria-hidden="true" />
                Deposit
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setDepositOpen(true)}
              >
                Withdraw
              </Button>
              <span className="text-[10px] text-muted-foreground">
                {positions.length} open · USD account
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-px border-t border-line/70 bg-line/70 sm:grid-cols-4 lg:contents">
            <Metric
              label="Equity"
              value={formatMoney(equity)}
              hint={`${positive ? "+" : ""}${formatSignedPercent(dayPnlPct)} today`}
              info="Balance plus the floating profit or loss of your open positions."
            />
            <Metric
              label="Free margin"
              value={formatMoney(freeMargin)}
              hint="Available to trade"
              info="Equity minus the margin reserved for open positions."
            />
            <Metric
              label="Margin used"
              value={formatMoney(usedMargin)}
              hint={
                equity > 0
                  ? `${((usedMargin / equity) * 100).toFixed(1)}% of equity`
                  : "0% of equity"
              }
              info={`Margin locked by open positions at ${formatLeverage(leverage)} leverage.`}
            />
            <Metric
              label="Margin level"
              value={marginLevel === null ? "—" : `${marginLevel.toFixed(2)}%`}
              valueClassName={lowMargin ? "text-loss" : undefined}
              hint={
                marginLevel === null
                  ? "No open margin"
                  : lowMargin
                    ? "Low margin"
                    : "Account health"
              }
              info="Equity divided by used margin. At or below 100% triggers a low-margin warning; at $0.00 equity all open trades are closed."
            />
          </div>
        </div>
      </Card>

      <DepositModal open={depositOpen} onOpenChange={setDepositOpen} />
    </>
  );
}