"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  ChevronDown,
  ChevronUp,
  History as HistoryIcon,
  Minimize2,
  Receipt,
  Search,
  ShieldAlert,
  Wallet,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { EmptyState } from "@/components/empty-state";
import { InstrumentIcon } from "@/components/instrument-icon";
import { Input } from "@/components/ui/input";
import { useAccount } from "@/lib/hooks/use-account";
import { useExecution } from "@/lib/hooks/use-execution";
import {
  LEVERAGE_OPTIONS,
  formatLeverage,
  setLeverage,
  useLeverage,
} from "@/lib/hooks/use-leverage";
import { getInstrument, watchlistSymbols } from "@/lib/mock/markets";
import type { Quote, Quotes } from "@/lib/services/types";
import type { CandlePaletteId } from "@/lib/trading/chart-palette";
import type {
  ChartDrawing,
  DrawingColorId,
  DrawingTool,
  NoteShape,
} from "@/lib/trading/drawings";
import type { IndicatorPrefs } from "@/lib/trading/indicators";
import type { ClosedPosition, TradeSide } from "@/lib/trading/types";
import { floatingPnlTotal } from "@/lib/trading/calc";
import {
  cn,
  formatMoney,
  formatPrice,
  formatSignedMoney,
  formatSignedPercent,
} from "@/lib/utils";
import {
  ChartPanel,
  ChartSourceToggle,
  PaletteMenu,
  TimeframeSelector,
  type ChartSource,
  type TimeframeLabel,
} from "./chart-panel";
import { DrawingMenu } from "./drawing-menu";
import { IndicatorMenu } from "./indicator-menu";
import { OpenPositions } from "./open-positions";
import { PendingOrders } from "./pending-orders";

const ONE_CLICK_KEY = "xelon.one-click-trading";

type TerminalPanel = "markets" | "trades" | "history" | null;

type TradingTerminalProps = {
  symbol: string;
  quote: Quote;
  quotes: Quotes;
  timeframeLabel: TimeframeLabel;
  onTimeframeChange: (label: TimeframeLabel) => void;
  chartSource: ChartSource;
  onChartSourceChange: (source: ChartSource) => void;
  paletteId: CandlePaletteId;
  onPaletteChange: (id: CandlePaletteId) => void;
  indicatorPrefs: IndicatorPrefs;
  onIndicatorPrefsChange: (next: IndicatorPrefs) => void;
  drawings: ChartDrawing[];
  onDrawingsChange: (next: ChartDrawing[]) => void;
  drawingTool: DrawingTool | null;
  onDrawingToolChange: (tool: DrawingTool | null) => void;
  drawingColor: DrawingColorId;
  onDrawingColorChange: (color: DrawingColorId) => void;
  drawingNoteShape: NoteShape;
  onDrawingNoteShapeChange: (shape: NoteShape) => void;
  onSelectSymbol: (symbol: string) => void;
  onExit: () => void;
};

function DockButton({
  active,
  onClick,
  icon: Icon,
  label,
  badge,
  floating,
}: {
  active: boolean;
  onClick: () => void;
  icon: LucideIcon;
  label: string;
  badge?: number;
  floating?: number | null;
}) {
  const floatingNeutral =
    floating != null && Math.abs(floating) < 0.005;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "inline-flex h-11 w-full flex-col items-center justify-center gap-0.5 rounded-lg px-3 text-[12px] font-bold transition-colors",
        active
          ? "bg-accent text-foreground"
          : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
      )}
    >
      <span className="inline-flex items-center gap-1.5 leading-none">
        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
        {label}
        {badge ? (
          <span className="rounded-full bg-primary/15 px-1.5 font-mono text-[9px] leading-4 text-brand">
            {badge}
          </span>
        ) : null}
      </span>
      {floating != null ? (
        <span
          className={cn(
            "font-mono text-[10px] font-bold leading-none tabular-nums",
            floatingNeutral
              ? "text-muted-foreground"
              : floating > 0
                ? "text-profit"
                : "text-loss",
          )}
        >
          {formatSignedMoney(floatingNeutral ? 0 : floating)}
        </span>
      ) : null}
    </button>
  );
}

function TerminalHistoryPanel({
  closedPositions,
}: {
  closedPositions: ClosedPosition[];
}) {
  const rows = useMemo(
    () => [...closedPositions].sort((a, b) => b.closedAt - a.closedAt),
    [closedPositions],
  );
  const total = rows.reduce(
    (sum, position) => sum + position.realizedPnl,
    0,
  );

  if (rows.length === 0) {
    return (
      <EmptyState
        icon={Receipt}
        title="No closed trades yet"
        description="Positions you close will be archived here with their realized result."
      />
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
        <span>
          {rows.length} closed trade{rows.length === 1 ? "" : "s"}
        </span>
        <span>
          Realized P/L{" "}
          <span
            className={cn(
              "font-mono tabular-nums",
              total >= 0 ? "text-profit" : "text-loss",
            )}
          >
            {formatMoney(total)}
          </span>
        </span>
      </div>
      <ul className="divide-y divide-line/60 overflow-hidden rounded-lg border border-line/70">
        {rows.map((position) => {
          const instrument = getInstrument(position.symbol);
          const positive = position.realizedPnl >= 0;
          const Icon = positive ? ArrowUpRight : ArrowDownRight;
          return (
            <li
              key={position.id}
              className="flex flex-wrap items-center gap-x-3 gap-y-1.5 bg-panel/40 px-3 py-2.5"
            >
              <span
                className={cn(
                  "inline-flex w-11 items-center justify-center rounded border px-1 py-0.5 text-[9px] font-bold uppercase",
                  position.side === "buy"
                    ? "border-gain/25 bg-gain/10 text-gain"
                    : "border-loss/25 bg-loss/10 text-loss",
                )}
              >
                {position.side}
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[12px] font-bold">
                  {position.symbol}{" "}
                  <span className="font-mono text-[10px] font-bold text-muted-foreground">
                    {position.lots.toFixed(2)} lots
                  </span>
                </p>
                <p className="mt-0.5 font-mono text-[10px] tabular-nums text-muted-foreground">
                  {formatPrice(position.openPrice, instrument.precision)} →{" "}
                  {formatPrice(position.closePrice, instrument.precision)} ·{" "}
                  {new Intl.DateTimeFormat("en-US", {
                    dateStyle: "medium",
                    timeStyle: "short",
                  }).format(position.closedAt)}
                </p>
              </div>
              <span
                className={cn(
                  "inline-flex items-center gap-0.5 font-mono text-[12px] font-bold tabular-nums",
                  positive ? "text-profit" : "text-loss",
                )}
              >
                <Icon className="h-3 w-3" aria-hidden="true" />
                {formatMoney(position.realizedPnl)}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function TradingTerminal({
  symbol,
  quote,
  quotes,
  timeframeLabel,
  onTimeframeChange,
  chartSource,
  onChartSourceChange,
  paletteId,
  onPaletteChange,
  indicatorPrefs,
  onIndicatorPrefsChange,
  drawings,
  onDrawingsChange,
  drawingTool,
  onDrawingToolChange,
  drawingColor,
  onDrawingColorChange,
  drawingNoteShape,
  onDrawingNoteShapeChange,
  onSelectSymbol,
  onExit,
}: TradingTerminalProps) {
  const instrument = getInstrument(symbol);
  const {
    positions,
    pendingOrders,
    closedPositions,
    balance,
    kycStatus,
    mode,
  } = useAccount();
  const { placeOrder } = useExecution();
  const leverage = useLeverage();
  const [panel, setPanel] = useState<TerminalPanel>(null);
  const [lots, setLots] = useState("0.10");
  const [placingSide, setPlacingSide] = useState<TradeSide | null>(null);
  const [confirmSide, setConfirmSide] = useState<TradeSide | null>(null);
  const [oneClick, setOneClick] = useState(false);
  const [enableOneClickOpen, setEnableOneClickOpen] = useState(false);
  const [marketQuery, setMarketQuery] = useState("");

  const verificationRequired = mode === "live" && kycStatus !== "approved";
  const lotsValue = Number.parseFloat(lots);
  const validLots = Number.isFinite(lotsValue) && lotsValue > 0 && lotsValue <= 50;
  const positive = quote.changePct >= 0;
  const ChangeIcon = positive ? ArrowUpRight : ArrowDownRight;
  const tradeCount = positions.length + pendingOrders.length;
  const floatingTotal = useMemo(
    () => floatingPnlTotal(positions, quotes),
    [positions, quotes],
  );

  useEffect(() => {
    try {
      setOneClick(window.localStorage.getItem(ONE_CLICK_KEY) === "1");
    } catch {
      // Storage is optional; one-click stays off.
    }
  }, []);

  function persistOneClick(next: boolean) {
    setOneClick(next);
    try {
      window.localStorage.setItem(ONE_CLICK_KEY, next ? "1" : "0");
    } catch {
      // In-memory choice still applies for this session.
    }
  }

  function handleOneClickClick() {
    if (verificationRequired) {
      return;
    }
    if (oneClick) {
      persistOneClick(false);
      toast.info("One-click trading off");
      return;
    }
    setEnableOneClickOpen(true);
  }

  function lotsError(): string | null {
    if (!Number.isFinite(lotsValue) || lotsValue <= 0) {
      return "Enter a lot size greater than 0.";
    }
    if (lotsValue > 50) {
      return "Maximum 50 lots.";
    }
    return null;
  }

  function stepLots(delta: number) {
    const base = Number.isFinite(lotsValue) ? lotsValue : 0.01;
    const next = Math.min(
      50,
      Math.max(0.01, Math.round((base + delta) * 100) / 100),
    );
    setLots(next.toFixed(2));
  }

  async function executeMarket(side: TradeSide) {
    const error = lotsError();
    if (error) {
      toast.error(error);
      return;
    }
    if (placingSide || verificationRequired || !validLots) {
      return;
    }
    const execPrice = side === "buy" ? quote.ask : quote.bid;
    setPlacingSide(side);
    let result: Awaited<ReturnType<typeof placeOrder>>;
    try {
      result = await placeOrder({
        symbol,
        side,
        lots: lotsValue,
        price: execPrice,
        leverage,
      });
    } finally {
      setPlacingSide(null);
    }
    if (!result.ok) {
      toast.error(result.message ?? "Order could not be placed.");
      return;
    }
    toast.success(
      `${side === "buy" ? "Buy" : "Sell"} ${lotsValue.toFixed(2)} ${symbol} opened @ ${formatPrice(result.position.openPrice, instrument.precision)}`,
    );
  }

  function handleSidePress(side: TradeSide) {
    if (verificationRequired || placingSide) {
      return;
    }
    const error = lotsError();
    if (error) {
      toast.error(error);
      return;
    }
    if (oneClick) {
      void executeMarket(side);
      return;
    }
    setConfirmSide(side);
  }

  function togglePanel(next: Exclude<TerminalPanel, null>) {
    setPanel((current) => (current === next ? null : next));
  }

  function focusLots() {
    setPanel(null);
    window.setTimeout(() => {
      document.getElementById("terminal-lots")?.focus();
    }, 0);
  }

  const normalizedQuery = marketQuery.trim().toLowerCase();
  const visibleMarkets = watchlistSymbols
    .map((item) => ({ symbol: item, instrument: getInstrument(item) }))
    .filter(
      ({ symbol: itemSymbol, instrument: itemInstrument }) =>
        !normalizedQuery ||
        itemSymbol.toLowerCase().includes(normalizedQuery) ||
        itemInstrument.name.toLowerCase().includes(normalizedQuery),
    );

  const marketList = (
    <div className="space-y-3">
      <div className="relative max-w-sm">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          value={marketQuery}
          onChange={(event) => setMarketQuery(event.target.value)}
          placeholder="Search markets…"
          aria-label="Search markets"
          className="h-9 pl-8 text-[12px]"
        />
      </div>
      {visibleMarkets.length === 0 ? (
        <p className="py-6 text-center text-xs text-muted-foreground">
          No markets match “{marketQuery}”.
        </p>
      ) : (
        <div className="grid gap-1.5 sm:grid-cols-2 xl:grid-cols-3">
          {visibleMarkets.map(({ symbol: itemSymbol, instrument: item }) => {
            const itemQuote = quotes[itemSymbol];
            if (!itemQuote) {
              return null;
            }
            const selected = itemSymbol === symbol;
            const itemPositive = itemQuote.changePct >= 0;
            return (
              <button
                key={itemSymbol}
                type="button"
                onClick={() => {
                  onSelectSymbol(itemSymbol);
                  setPanel(null);
                }}
                aria-pressed={selected}
                className={cn(
                  "flex items-center gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors",
                  selected
                    ? "border-primary/40 bg-primary/[0.06]"
                    : "border-line/70 bg-panel-soft/40 hover:border-line hover:bg-accent/40",
                )}
              >
                <InstrumentIcon
                  symbol={itemSymbol}
                  category={item.category}
                  size={18}
                />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 text-[12px] font-bold">
                    {itemSymbol}
                    {selected ? (
                      <span className="text-[9px] font-bold uppercase tracking-wide text-foreground">
                        Selected
                      </span>
                    ) : null}
                  </span>
                  <span className="block truncate text-[10px] text-muted-foreground">
                    {item.name}
                  </span>
                </span>
                <span className="text-right">
                  <span className="block font-mono text-[12px] font-bold tabular-nums text-foreground">
                    {formatPrice(itemQuote.bid, item.precision)}
                  </span>
                  <span
                    className={cn(
                      "font-mono text-[10px] font-bold tabular-nums",
                      itemPositive ? "text-gain" : "text-loss",
                    )}
                  >
                    {formatSignedPercent(itemQuote.changePct)}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );

  const sideButtonBase =
    "flex h-12 w-full min-w-0 items-center justify-between gap-1.5 rounded-[2px] border px-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50 sm:gap-3 sm:px-4";

  return (
    <div
      role="dialog"
      aria-modal
      aria-label={`${symbol} trading terminal`}
      className="fixed inset-0 z-40 flex h-dvh flex-col overflow-hidden overscroll-none bg-background text-foreground"
    >
      <header className="shrink-0 border-b border-line bg-panel/70 px-3 py-2 sm:px-4">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => togglePanel("markets")}
            aria-expanded={panel === "markets"}
            className="inline-flex h-10 items-center gap-2.5 rounded-lg border border-line bg-panel-soft px-2.5 text-left transition-colors hover:border-line/80 hover:bg-accent/60"
          >
            <InstrumentIcon
              symbol={symbol}
              category={instrument.category}
              size={20}
            />
            <span className="flex items-center gap-3">
              <span className="flex items-center gap-1 text-[13px] font-bold">
                {symbol}
                <ChevronDown
                  className="h-3.5 w-3.5 text-muted-foreground"
                  aria-hidden="true"
                />
              </span>
              <span className="hidden text-[10px] text-muted-foreground lg:inline">
                {instrument.name}
              </span>
            </span>
          </button>

          <div className="hidden items-baseline gap-2 md:flex">
            <span className="font-mono text-[18px] font-bold tabular-nums text-foreground">
              {formatPrice(quote.bid, instrument.precision)}
            </span>
            <span
              className={cn(
                "inline-flex items-center gap-0.5 font-mono text-[11px] font-bold tabular-nums",
                positive ? "text-gain" : "text-loss",
              )}
            >
              <ChangeIcon className="h-3 w-3" aria-hidden="true" />
              {formatSignedPercent(quote.changePct)}
            </span>
          </div>

          <div className="hidden items-center gap-2 text-[10px] text-muted-foreground xl:flex">
            <span className="h-3 w-px bg-line" />
            <span>
              Balance{" "}
              <span className="font-mono font-bold tabular-nums text-foreground">
                {formatMoney(balance)}
              </span>
            </span>
            <span
              className={cn(
                "rounded border px-1 py-px text-[9px] font-bold uppercase tracking-wide",
                mode === "live"
                  ? "border-gain/60 bg-gain/10 text-gain shadow-[0_0_12px_hsl(var(--gain)/0.4)]"
                  : "border-line text-muted-foreground",
              )}
            >
              {mode === "live" ? "Live" : "Practice"}
            </span>
          </div>

          <div className="ml-auto flex flex-wrap items-center gap-2">
            <label className="inline-flex h-[30px] items-center gap-1.5 rounded-[2px] border border-line bg-panel-soft px-2 text-[10px] font-bold text-muted-foreground">
              <span className="uppercase tracking-[0.08em]">Leverage</span>
              <select
                aria-label="Leverage"
                value={leverage}
                onChange={(event) => setLeverage(Number(event.target.value))}
                className="cursor-pointer bg-transparent font-mono text-[10px] font-bold tabular-nums text-foreground outline-none"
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
            <button
              type="button"
              onClick={handleOneClickClick}
              disabled={verificationRequired}
              aria-pressed={oneClick}
              aria-label={
                oneClick
                  ? "Disable one-click trading"
                  : "Enable one-click trading"
              }
              title={
                oneClick
                  ? "One-click trading is on — tap to disable"
                  : "Enable one-click trading"
              }
              className={cn(
                "inline-flex h-[30px] items-center gap-1.5 rounded-lg border px-2 text-[10px] font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-50",
                oneClick
                  ? "border-primary/45 bg-primary/10 text-brand"
                  : "border-line bg-panel-soft text-muted-foreground hover:text-foreground",
              )}
            >
              <Zap className="h-3.5 w-3.5" aria-hidden="true" />
              {oneClick ? "1-click on" : "1-click off"}
            </button>
            <TimeframeSelector
              value={timeframeLabel}
              onChange={onTimeframeChange}
            />
            <ChartSourceToggle
              value={chartSource}
              onChange={onChartSourceChange}
            />
            <IndicatorMenu
              prefs={indicatorPrefs}
              onChange={onIndicatorPrefsChange}
            />
            <DrawingMenu
              tool={drawingTool}
              color={drawingColor}
              noteShape={drawingNoteShape}
              drawingCount={drawings.length}
              onToolChange={onDrawingToolChange}
              onColorChange={onDrawingColorChange}
              onNoteShapeChange={onDrawingNoteShapeChange}
              onClear={() => onDrawingsChange([])}
            />
            <PaletteMenu paletteId={paletteId} onChange={onPaletteChange} />
            <button
              type="button"
              onClick={onExit}
              aria-label="Exit zoom"
              title="Exit zoom (Esc)"
              className="inline-flex h-[30px] items-center gap-1.5 rounded-lg border border-line bg-panel-soft px-2 text-[10px] font-bold text-muted-foreground transition-colors hover:text-foreground"
            >
              <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Exit zoom</span>
            </button>
          </div>
        </div>

        <div className="mt-2">
          <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => handleSidePress("sell")}
              disabled={verificationRequired || Boolean(placingSide)}
              aria-label={`Sell ${symbol} at ${formatPrice(quote.bid, instrument.precision)}`}
              className={cn(
                sideButtonBase,
                "border-[color:var(--trade-sell)] bg-[color:var(--trade-sell)] text-[color:var(--trade-sell-foreground)] hover:bg-[color:var(--trade-sell-hover)]",
              )}
            >
              <span className="text-[9px] font-extrabold uppercase leading-none tracking-[0.1em] sm:text-[13px] sm:tracking-[0.14em]">
                Sell
              </span>
              <span className="whitespace-nowrap font-mono text-[11px] font-bold leading-none tabular-nums sm:text-[17px]">
                {formatPrice(quote.bid, instrument.precision)}
              </span>
            </button>

            <div className="flex h-12 items-center overflow-hidden rounded-[2px] border border-line bg-panel-soft">
              <span className="flex h-full flex-col justify-center pl-2 pr-1 sm:pl-3.5">
                <span className="text-[7px] font-bold uppercase leading-none tracking-[0.14em] text-muted-foreground sm:text-[8px]">
                  Lots
                </span>
                <input
                  id="terminal-lots"
                  type="text"
                  inputMode="decimal"
                  value={lots}
                  onChange={(event) => setLots(event.target.value)}
                  aria-label="Lot size"
                  className="mt-1 w-[52px] bg-transparent text-center font-mono text-[13px] font-bold tabular-nums text-foreground outline-none sm:w-[72px] sm:text-[15px]"
                />
              </span>
              <span className="flex h-full w-8 flex-col border-l border-line sm:w-9">
                <button
                  type="button"
                  onClick={() => stepLots(0.01)}
                  aria-label="Increase lot size"
                  className="flex flex-1 items-center justify-center text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => stepLots(-0.01)}
                  aria-label="Decrease lot size"
                  className="flex flex-1 items-center justify-center border-t border-line text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </span>
            </div>

            <button
              type="button"
              onClick={() => handleSidePress("buy")}
              disabled={verificationRequired || Boolean(placingSide)}
              aria-label={`Buy ${symbol} at ${formatPrice(quote.ask, instrument.precision)}`}
              className={cn(
                sideButtonBase,
                "border-[color:var(--trade-buy)] bg-[color:var(--trade-buy)] text-[color:var(--trade-buy-foreground)] hover:bg-[color:var(--trade-buy-hover)]",
              )}
            >
              <span className="text-[9px] font-extrabold uppercase leading-none tracking-[0.1em] sm:text-[13px] sm:tracking-[0.14em]">
                Buy
              </span>
              <span className="whitespace-nowrap font-mono text-[11px] font-bold leading-none tabular-nums sm:text-[17px]">
                {formatPrice(quote.ask, instrument.precision)}
              </span>
            </button>
          </div>

          {verificationRequired ? (
            <div className="mt-2 flex">
              <Link
                href="/dashboard/verification"
                className="inline-flex h-9 items-center gap-2 rounded-lg border border-primary/30 bg-primary/[0.06] px-3 text-[10px] text-muted-foreground transition-colors hover:text-foreground"
              >
                <ShieldAlert
                  className="h-3.5 w-3.5 shrink-0 text-brand"
                  aria-hidden="true"
                />
                {kycStatus === "pending"
                  ? "Verification pending"
                  : "Verify to trade live"}
                <span className="font-bold text-brand">View</span>
              </Link>
            </div>
          ) : null}
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-hidden px-2 py-1.5 sm:px-3">
        <ChartPanel
          variant="terminal"
          locked={panel !== null}
          symbol={symbol}
          quote={quote}
          timeframeLabel={timeframeLabel}
          onTimeframeChange={onTimeframeChange}
          chartSource={chartSource}
          onChartSourceChange={onChartSourceChange}
          paletteId={paletteId}
          onPaletteChange={onPaletteChange}
          indicatorPrefs={indicatorPrefs}
          onIndicatorPrefsChange={onIndicatorPrefsChange}
          drawings={drawings}
          onDrawingsChange={onDrawingsChange}
          drawingTool={panel === null ? drawingTool : null}
          onDrawingToolChange={onDrawingToolChange}
          drawingColor={drawingColor}
          onDrawingColorChange={onDrawingColorChange}
          drawingNoteShape={drawingNoteShape}
          onDrawingNoteShapeChange={onDrawingNoteShapeChange}
        />
      </div>

      <footer className="shrink-0 border-t border-line bg-panel/80">
        {panel ? (
          <div className="h-[38vh] max-h-[26rem] min-h-0 touch-pan-y overflow-y-auto overscroll-contain border-b border-line bg-background/40 p-3 sm:p-4">
            {panel === "markets" ? marketList : null}
            {panel === "trades" ? (
              <div className="grid gap-3 lg:grid-cols-2">
                <OpenPositions
                  onOpenTrade={focusLots}
                  activeSymbol={symbol}
                  onSelectSymbol={onSelectSymbol}
                  onOpenChart={(nextSymbol) => {
                    onSelectSymbol(nextSymbol);
                    setPanel(null);
                  }}
                  onDismissPanel={() => setPanel(null)}
                />
                <PendingOrders />
              </div>
            ) : null}
            {panel === "history" ? (
              <TerminalHistoryPanel closedPositions={closedPositions} />
            ) : null}
          </div>
        ) : null}
        <div className="grid shrink-0 grid-cols-3 gap-2 px-2 py-2 sm:px-3">
          <DockButton
            active={panel === "markets"}
            onClick={() => togglePanel("markets")}
            icon={BarChart3}
            label="Markets"
          />
          <DockButton
            active={panel === "trades"}
            onClick={() => togglePanel("trades")}
            icon={Wallet}
            label="Open trades"
            badge={tradeCount}
            floating={positions.length > 0 ? floatingTotal : null}
          />
          <DockButton
            active={panel === "history"}
            onClick={() => togglePanel("history")}
            icon={HistoryIcon}
            label="History"
          />
        </div>
      </footer>

      <ConfirmDialog
        open={Boolean(confirmSide)}
        onOpenChange={(open) => {
          if (!open) {
            setConfirmSide(null);
          }
        }}
        title={
          confirmSide
            ? `Confirm ${confirmSide === "buy" ? "BUY" : "SELL"} order`
            : ""
        }
        confirmLabel={
          confirmSide
            ? `${confirmSide === "buy" ? "Buy" : "Sell"} ${
                Number.isFinite(lotsValue) ? lotsValue.toFixed(2) : "0.00"
              } ${symbol}`
            : undefined
        }
        destructive={confirmSide === "sell"}
        confirmVariant={confirmSide === "buy" ? "success" : "destructive"}
        onConfirm={() => {
          const side = confirmSide;
          setConfirmSide(null);
          if (side) {
            void executeMarket(side);
          }
        }}
        description={
          confirmSide ? (
            <div className="mt-2">
              <dl className="space-y-2 rounded-lg border border-line bg-panel-soft p-3 text-[12px]">
                <div className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">Symbol</dt>
                  <dd className="font-mono font-bold">{symbol}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">Type</dt>
                  <dd
                    className={cn(
                      "font-bold",
                      confirmSide === "buy" ? "text-gain" : "text-loss",
                    )}
                  >
                    {confirmSide === "buy" ? "Buy / Long" : "Sell / Short"}
                  </dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">Lot size</dt>
                  <dd className="font-mono">
                    {Number.isFinite(lotsValue)
                      ? lotsValue.toFixed(2)
                      : "0.00"}
                  </dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">Price</dt>
                  <dd className="font-mono">
                    {formatPrice(
                      confirmSide === "buy" ? quote.ask : quote.bid,
                      instrument.precision,
                    )}
                  </dd>
                </div>
              </dl>
            </div>
          ) : null
        }
      />

      <ConfirmDialog
        open={enableOneClickOpen}
        onOpenChange={setEnableOneClickOpen}
        title="Enable one-click trading?"
        confirmLabel="Enable one-click"
        onConfirm={() => {
          setEnableOneClickOpen(false);
          persistOneClick(true);
          toast.success("One-click trading on", {
            description: "Sell and Buy fill instantly on a single tap.",
          });
        }}
        description={
          <div className="mt-2 space-y-2 text-[12px] leading-relaxed">
            <p>
              Sell and Buy will execute immediately at the current price with no
              confirmation step — just like MT5.
            </p>
            <p className="text-muted-foreground">
              Leveraged trading is high risk. You can lose more than your
              deposit. This warning is shown once — after that, orders execute
              on a single tap.
            </p>
          </div>
        }
      />
    </div>
  );
}
