"use client";

import { useMemo, useState } from "react";
import {
  ArrowDownRight,
  ArrowUpRight,
  CandlestickChart,
  ChevronDown,
  Minus,
  Target,
  Wallet,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { EmptyState } from "@/components/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAccount } from "@/lib/hooks/use-account";
import { useExecution } from "@/lib/hooks/use-execution";
import { useMarketData } from "@/lib/hooks/use-market-data";
import { getInstrument } from "@/lib/mock/markets";
import {
  floatingPnlTotal,
  positionPnl,
  quoteToUsd,
} from "@/lib/trading/calc";
import { openPositionProtectionMenu } from "@/lib/trading/position-protection";
import type { Quotes } from "@/lib/services/types";
import type { Position } from "@/lib/trading/types";
import {
  cn,
  formatMoney,
  formatPrice,
  formatSignedMoney,
} from "@/lib/utils";

type BulkAction = "all" | "winning" | "losing";

const bulkLabels: Record<BulkAction, string> = {
  all: "Close all positions",
  winning: "Close all winning positions",
  losing: "Close all losing positions",
};

function closePriceFor(position: Position, quotes: Quotes): number {
  const quote = quotes[position.symbol];
  if (!quote) {
    return position.openPrice;
  }
  return position.side === "buy" ? quote.bid : quote.ask;
}

function pnlFor(position: Position, quotes: Quotes): number {
  const instrument = getInstrument(position.symbol);
  return positionPnl(
    position,
    closePriceFor(position, quotes),
    instrument.contractSize,
    quoteToUsd(instrument, quotes),
  );
}

function PositionRow({
  position,
  onClose,
  onSelect,
}: {
  position: Position;
  onClose: (position: Position) => void;
  onSelect: (position: Position) => void;
}) {
  const { quotes } = useMarketData();
  const instrument = getInstrument(position.symbol);
  const quote = quotes[position.symbol];
  const currentPrice = quote
    ? position.side === "buy"
      ? quote.bid
      : quote.ask
    : position.openPrice;
  const pnl = positionPnl(
    position,
    currentPrice,
    instrument.contractSize,
    quoteToUsd(instrument, quotes),
  );
  const neutral = Math.abs(pnl) < 0.005;
  const toneClass = neutral
    ? "text-muted-foreground"
    : pnl > 0
      ? "text-profit"
      : "text-loss";
  const pending = Boolean(position.pendingUntil && position.pendingUntil > Date.now());
  const ChangeIcon = neutral ? Minus : pnl > 0 ? ArrowUpRight : ArrowDownRight;
  const { modifyPosition } = useExecution();

  function clearLevel(field: "stopLoss" | "takeProfit") {
    void modifyPosition(
      position.id,
      field === "stopLoss" ? { stopLoss: null } : { takeProfit: null },
    ).then((result) => {
      if (!result.ok) {
        toast.error(result.message ?? "The level could not be removed.");
        return;
      }
      toast.success(
        `${field === "stopLoss" ? "Stop loss" : "Take profit"} removed`,
      );
    });
  }

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`Actions for ${position.symbol} ${position.side} position`}
      title="Tap to open chart or modify TP/SL"
      onClick={() => onSelect(position)}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) {
          return;
        }
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect(position);
        }
      }}
      className={cn(
        "grid cursor-pointer grid-cols-[1fr_auto] items-center gap-x-4 gap-y-2 border-b border-line/60 px-4 py-3 transition-colors last:border-b-0 hover:bg-accent/30 focus-visible:bg-accent/30 focus-visible:outline-none sm:px-5",
        pending && "opacity-60",
      )}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <Badge
          variant={position.side === "buy" ? "success" : "destructive"}
          className="px-1.5 uppercase"
        >
          {position.side}
        </Badge>
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-[13px] font-bold">
            {position.symbol}
            <span className="font-mono text-[10px] font-bold text-muted-foreground">
              {position.lots.toFixed(2)} lots
            </span>
            {pending ? (
              <span className="text-[9px] font-bold uppercase tracking-wide text-muted-foreground">
                Opening…
              </span>
            ) : null}
          </p>
          <p className="mt-0.5 font-mono text-[10px] tabular-nums text-muted-foreground">
            Open {formatPrice(position.openPrice, instrument.precision)} · Now{" "}
            {formatPrice(currentPrice, instrument.precision)}
          </p>
          {position.stopLoss !== undefined ||
          position.takeProfit !== undefined ? (
            <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 font-mono text-[10px] tabular-nums">
              {position.stopLoss !== undefined ? (
                <span className="inline-flex items-center gap-0.5 text-loss">
                  SL {formatPrice(position.stopLoss, instrument.precision)}
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      clearLevel("stopLoss");
                    }}
                    aria-label={`Remove stop loss from ${position.symbol} position`}
                    className="rounded p-0.5 text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-loss"
                  >
                    <X className="h-2.5 w-2.5" aria-hidden="true" />
                  </button>
                </span>
              ) : null}
              {position.takeProfit !== undefined ? (
                <span className="inline-flex items-center gap-0.5 text-[#228B22]">
                  TP {formatPrice(position.takeProfit, instrument.precision)}
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      clearLevel("takeProfit");
                    }}
                    aria-label={`Remove take profit from ${position.symbol} position`}
                    className="rounded p-0.5 text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-[#228B22]"
                  >
                    <X className="h-2.5 w-2.5" aria-hidden="true" />
                  </button>
                </span>
              ) : null}
            </p>
          ) : null}
        </div>
      </div>

      <div className="flex items-center justify-end gap-2 text-right">
        <span
          className={cn(
            "inline-flex items-center gap-0.5 rounded px-1 font-mono text-[12px] font-bold tabular-nums",
            toneClass,
          )}
        >
          <ChangeIcon className="h-3 w-3" aria-hidden="true" />
          {formatMoney(neutral ? 0 : pnl)}
        </span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={(event) => {
            event.stopPropagation();
            onClose(position);
          }}
          disabled={pending}
          aria-label={`Close ${position.symbol} position`}
        >
          Close
        </Button>
      </div>
    </div>
  );
}

export function OpenPositions({
  onOpenTrade,
  activeSymbol,
  onSelectSymbol,
  onOpenChart,
  onDismissPanel,
}: {
  onOpenTrade?: () => void;
  activeSymbol?: string;
  onSelectSymbol?: (symbol: string) => void;
  onOpenChart?: (symbol: string) => void;
  onDismissPanel?: () => void;
} = {}) {
  const { quotes } = useMarketData();
  const { positions } = useAccount();
  const { closePosition } = useExecution();
  const [closing, setClosing] = useState<Position | null>(null);
  const [bulk, setBulk] = useState<BulkAction | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const selected = selectedId
    ? positions.find((position) => position.id === selectedId) ?? null
    : null;
  const selectedInstrument = selected ? getInstrument(selected.symbol) : null;
  const floatingTotal = useMemo(
    () => floatingPnlTotal(positions, quotes),
    [positions, quotes],
  );
  const floatingNeutral = Math.abs(floatingTotal) < 0.005;

  function handleOpenChart(position: Position) {
    setSelectedId(null);
    if (onOpenChart) {
      onOpenChart(position.symbol);
      return;
    }
    if (activeSymbol !== position.symbol) {
      onSelectSymbol?.(position.symbol);
    }
  }

  function handleModify(position: Position) {
    setSelectedId(null);
    if (activeSymbol && activeSymbol !== position.symbol) {
      onSelectSymbol?.(position.symbol);
    }
    onDismissPanel?.();
    openPositionProtectionMenu(position.id);
  }

  const closingQuote = closing ? quotes[closing.symbol] : null;
  const closingPrice =
    closing && closingQuote
      ? closing.side === "buy"
        ? closingQuote.bid
        : closingQuote.ask
      : closing?.openPrice;

  const bulkTargets = useMemo(() => {
    if (!bulk) {
      return [] as Position[];
    }
    if (bulk === "all") {
      return positions;
    }
    return positions.filter((position) => {
      const pnl = pnlFor(position, quotes);
      return bulk === "winning" ? pnl >= 0 : pnl < 0;
    });
  }, [bulk, positions, quotes]);

  async function handleClose() {
    if (!closing || closingPrice === undefined) {
      return;
    }
    const target = closing;
    setClosing(null);
    const result = await closePosition(target.id, closingPrice);
    if (!result.ok) {
      toast.error(result.message ?? "Position not found");
      return;
    }
    toast(result.realizedPnl >= 0 ? "Position closed in profit" : "Position closed at a loss", {
      description: `${target.symbol} · realized P/L ${formatMoney(result.realizedPnl)}`,
    });
  }

  async function handleBulkClose() {
    if (!bulk) {
      return;
    }
    const targets = bulkTargets;
    setBulk(null);
    if (targets.length === 0) {
      return;
    }

    let closed = 0;
    let realized = 0;
    let failed = 0;

    for (const position of targets) {
      const result = await closePosition(position.id, closePriceFor(position, quotes));
      if (result.ok) {
        closed += 1;
        realized += result.realizedPnl;
      } else {
        failed += 1;
      }
    }

    if (closed === 0) {
      toast.error("Positions could not be closed.");
      return;
    }

    toast.success(`Closed ${closed} position${closed === 1 ? "" : "s"}`, {
      description: `${failed ? `${failed} failed · ` : ""}Realized P/L ${formatMoney(realized)}`,
    });
  }

  function focusTicket() {
    const ticket = document.getElementById("quick-trade");
    ticket?.scrollIntoView({ behavior: "smooth", block: "center" });
    document.getElementById("lot-size")?.focus({ preventScroll: true });
  }

  return (
    <Card className="flex h-full flex-col overflow-hidden">
      <CardHeader className="flex-row items-start justify-between space-y-0 pb-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <CardTitle>Open positions</CardTitle>
            {positions.length > 0 ? (
              <span
                aria-label="Floating profit or loss"
                className={cn(
                  "font-mono text-[13px] font-bold tabular-nums",
                  floatingNeutral
                    ? "text-muted-foreground"
                    : floatingTotal > 0
                      ? "text-profit"
                      : "text-loss",
                )}
              >
                {formatSignedMoney(floatingNeutral ? 0 : floatingTotal)}
              </span>
            ) : null}
          </div>
          <p className="text-xs text-muted-foreground">
            {positions.length} open · live P/L
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <Badge variant="outline" className="text-[9px]">
            {positions.length}
          </Badge>
          {positions.length > 0 ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" className="gap-1">
                  Close all
                  <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => setBulk("all")}>
                  Close all positions
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setBulk("winning")}>
                  Close all winning
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setBulk("losing")}>
                  Close all losing
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>
      </CardHeader>

      <CardContent className="flex flex-1 flex-col px-0 pb-0">
        {positions.length === 0 ? (
          <div className="flex flex-1 items-center justify-center pb-6">
            <EmptyState
              icon={Wallet}
              title="No open positions"
              description="No open positions."
              action={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={onOpenTrade ?? focusTicket}
                >
                  Open a trade
                </Button>
              }
            />
          </div>
        ) : (
          <div className="border-t border-line/60">
            {positions.map((position) => (
              <PositionRow
                key={position.id}
                position={position}
                onClose={setClosing}
                onSelect={(target) => setSelectedId(target.id)}
              />
            ))}
          </div>
        )}
      </CardContent>

      <Dialog
        open={Boolean(selected && selectedInstrument)}
        onOpenChange={(open) => {
          if (!open) {
            setSelectedId(null);
          }
        }}
      >
        <DialogContent>
          {selected && selectedInstrument ? (
            <>
              <DialogHeader>
                <DialogTitle>Open chart for {selected.symbol}?</DialogTitle>
                <DialogDescription>
                  {selected.side === "buy" ? "Buy" : "Sell"}{" "}
                  {selected.lots.toFixed(2)} lots at{" "}
                  {formatPrice(selected.openPrice, selectedInstrument.precision)}.
                  Open its chart or modify the stop loss and take profit.
                </DialogDescription>
              </DialogHeader>
              <div className="mt-4 space-y-2">
                <Button
                  type="button"
                  className="h-auto w-full justify-start gap-3 px-3.5 py-3 text-left"
                  onClick={() => handleOpenChart(selected)}
                >
                  <CandlestickChart
                    className="h-4 w-4 shrink-0"
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] font-bold">
                      Open chart
                    </span>
                    <span className="mt-0.5 block text-[11px] font-normal opacity-80">
                      Show {selected.symbol} on the trading chart
                    </span>
                  </span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="h-auto w-full justify-start gap-3 px-3.5 py-3 text-left"
                  onClick={() => handleModify(selected)}
                >
                  <Target className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] font-bold">
                      Modify TP/SL
                    </span>
                    <span className="mt-0.5 block text-[11px] font-normal text-muted-foreground">
                      Set take profit or stop loss on the chart
                    </span>
                  </span>
                </Button>
              </div>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setSelectedId(null)}
                >
                  Cancel
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(closing)}
        onOpenChange={(open) => {
          if (!open) {
            setClosing(null);
          }
        }}
        title={`Close ${closing?.symbol ?? ""} position?`}
        confirmLabel="Close position"
        destructive
        onConfirm={handleClose}
        description={
          closing && closingPrice !== undefined ? (
            <span>
              Close {closing.lots.toFixed(2)} {closing.symbol} lots at{" "}
              {formatPrice(closingPrice, getInstrument(closing.symbol).precision)}?
              Realized P/L settles to your balance.
            </span>
          ) : null
        }
      />

      <ConfirmDialog
        open={Boolean(bulk)}
        onOpenChange={(open) => {
          if (!open) {
            setBulk(null);
          }
        }}
        title={bulk ? `${bulkLabels[bulk]}?` : ""}
        confirmLabel={
          bulkTargets.length > 0
            ? `Close ${bulkTargets.length} position${bulkTargets.length === 1 ? "" : "s"}`
            : "Nothing to close"
        }
        destructive
        onConfirm={handleBulkClose}
        description={
          <span>
            {bulkTargets.length > 0
              ? `Close ${bulkTargets.length} position${
                  bulkTargets.length === 1 ? "" : "s"
                } at market price?`
              : "No positions match this filter."}
          </span>
        }
      />
    </Card>
  );
}
