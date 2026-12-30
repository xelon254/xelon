"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useTheme } from "next-themes";
import {
  ArrowDownRight,
  ArrowUpRight,
  Check,
  Maximize2,
  Minimize2,
  Palette,
} from "lucide-react";
import { toast } from "sonner";

import { ChartSkeleton } from "@/components/charts/chart-skeleton";
import type {
  ChartLine,
  ChartLineLabel,
  ChartLineLabelTone,
  ChartLineMeta,
} from "@/components/charts/price-chart";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { InstrumentIcon } from "@/components/instrument-icon";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAccount } from "@/lib/hooks/use-account";
import { useExecution } from "@/lib/hooks/use-execution";
import { useLocalStorage } from "@/lib/hooks/use-local-storage";
import {
  useMarketCandles,
  useMarketData,
} from "@/lib/hooks/use-market-data";
import {
  CANDLE_PALETTES,
  CHART_PALETTE_STORAGE_KEY,
  DEFAULT_CANDLE_PALETTE_ID,
  getCandlePalette,
  type CandlePaletteId,
} from "@/lib/trading/chart-palette";
import {
  DEFAULT_DRAWING_COLOR_ID,
  DEFAULT_NOTE_SHAPE,
  DRAWINGS_STORAGE_KEY,
  DRAWING_COLOR_STORAGE_KEY,
  DRAWING_NOTE_SHAPE_STORAGE_KEY,
  getNoteShape,
  normalizeDrawingStore,
  normalizeDrawings,
  type ChartDrawing,
  type DrawingColorId,
  type DrawingStore,
  type DrawingTool,
  type NoteShape,
} from "@/lib/trading/drawings";
import {
  INDICATORS_STORAGE_KEY,
  buildIndicatorConfigs,
  getIndicatorDefinition,
  normalizeIndicatorPrefs,
  type IndicatorPrefs,
} from "@/lib/trading/indicators";
import {
  clearMarketDraftLevel,
  setMarketDraftLevel,
  useMarketDraft,
} from "@/lib/trading/market-draft";
import {
  clearPositionProtectionPlacement,
  openPositionProtectionLinePrompt,
  openPositionProtectionMenu,
  setPositionProtectionPlacementPrice,
  usePositionProtection,
} from "@/lib/trading/position-protection";
import type {
  ModifyPendingOrderRequest,
  Quote,
  Quotes,
} from "@/lib/services/types";
import { getInstrument, type Instrument } from "@/lib/mock/markets";
import { positionPnl, quoteToUsd } from "@/lib/trading/calc";
import {
  isStopLimitType,
  pendingOrderLabel,
  pendingOrderSide,
  validateProtection,
} from "@/lib/trading/orders";
import {
  updatePendingDraftPrice,
  usePendingDraft,
} from "@/lib/trading/pending-draft";
import type { Position } from "@/lib/trading/types";
import {
  cn,
  formatPrice,
  formatSignedMoney,
  formatSignedPercent,
} from "@/lib/utils";
import { DrawingMenu } from "./drawing-menu";
import { IndicatorMenu } from "./indicator-menu";

const PriceChart = dynamic(
  () =>
    import("@/components/charts/price-chart").then((mod) => mod.PriceChart),
  {
    ssr: false,
    loading: () => <ChartSkeleton />,
  },
);

const timeframes = [
  { label: "1m", seconds: 60, volatility: 0.00035, granularity: "M1", count: 300 },
  { label: "5m", seconds: 300, volatility: 0.0007, granularity: "M5", count: 300 },
  { label: "15m", seconds: 900, volatility: 0.001, granularity: "M15", count: 300 },
  { label: "30m", seconds: 1800, volatility: 0.0012, granularity: "M30", count: 300 },
  { label: "1h", seconds: 3600, volatility: 0.0015, granularity: "H1", count: 500 },
  { label: "4h", seconds: 14400, volatility: 0.0022, granularity: "H4", count: 1000 },
  { label: "1D", seconds: 86400, volatility: 0.0032, granularity: "D", count: 1100 },
  { label: "1W", seconds: 604800, volatility: 0.0055, granularity: "W1", count: 180 },
  { label: "1M", seconds: 2592000, volatility: 0.0075, granularity: "MN", count: 36 },
] as const;

type Timeframe = (typeof timeframes)[number];
export type TimeframeLabel = Timeframe["label"];
export type ChartSource = "live" | "historical";

// Position and pending levels are dotted; only live Bid/Ask stay solid.
const LINE_COLORS = {
  buy: "#228B22",
  sell: "#FF0000",
  stopLoss: "#FF0000",
  takeProfit: "#228B22",
} as const;

export function TimeframeSelector({
  value,
  onChange,
}: {
  value: TimeframeLabel;
  onChange: (label: TimeframeLabel) => void;
}) {
  const stripRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef<HTMLButtonElement>(null);
  const dragRef = useRef<{
    startX: number;
    startScroll: number;
    moved: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);

  useEffect(() => {
    const strip = stripRef.current;
    const active = activeRef.current;
    if (!strip || !active) {
      return;
    }
    const box = strip.getBoundingClientRect();
    const rect = active.getBoundingClientRect();
    if (rect.left < box.left) {
      strip.scrollLeft -= box.left - rect.left;
    } else if (rect.right > box.right) {
      strip.scrollLeft += rect.right - box.right;
    }
  }, [value]);

  function handlePointerDown(event: React.PointerEvent<HTMLDivElement>) {
    suppressClickRef.current = false;
    if (event.pointerType !== "mouse" || event.button !== 0) {
      return;
    }
    dragRef.current = {
      startX: event.clientX,
      startScroll: event.currentTarget.scrollLeft,
      moved: false,
    };
  }

  function handlePointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag) {
      return;
    }
    const dx = event.clientX - drag.startX;
    if (!drag.moved) {
      if (Math.abs(dx) < 4) {
        return;
      }
      drag.moved = true;
      suppressClickRef.current = true;
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    event.currentTarget.scrollLeft = drag.startScroll - dx;
  }

  function handlePointerEnd(event: React.PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag) {
      return;
    }
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }

  return (
    <div
      ref={stripRef}
      role="group"
      aria-label="Chart timeframe"
      title="Drag to see more timeframes"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
      className="no-scrollbar flex w-[156px] shrink-0 cursor-grab touch-pan-x select-none items-center gap-0.5 overflow-x-auto rounded-lg border border-line bg-panel-soft p-0.5 active:cursor-grabbing"
    >
      {timeframes.map((item) => {
        const active = item.label === value;
        return (
          <button
            key={item.label}
            ref={active ? activeRef : undefined}
            type="button"
            draggable={false}
            onClick={() => {
              if (suppressClickRef.current) {
                return;
              }
              onChange(item.label);
            }}
            aria-pressed={active}
            className={cn(
              "h-6 w-9 shrink-0 rounded-md font-mono text-[11px] transition-colors",
              active
                ? "bg-[#161A22] font-extrabold text-white shadow-sm ring-1 ring-black/20 dark:bg-[#0A2148] dark:text-white dark:ring-primary/70 dark:shadow-[0_0_0_1px_rgba(255,207,1,0.12)]"
                : "font-semibold text-muted-foreground hover:bg-accent/60 hover:text-foreground",
            )}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}

export function ChartSourceToggle({
  value,
  onChange,
}: {
  value: ChartSource;
  onChange: (source: ChartSource) => void;
}) {
  const options: { value: ChartSource; label: string; title: string }[] = [
    { value: "live", label: "Live", title: "Real-time market feed" },
    {
      value: "historical",
      label: "History",
      title: "Provider-imported historical OHLCV data",
    },
  ];
  return (
    <div
      role="group"
      aria-label="Chart data source"
      className="flex shrink-0 items-center gap-0.5 rounded-lg border border-line bg-panel-soft p-0.5"
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            title={option.title}
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={cn(
              "h-6 rounded-md px-2 text-[10px] font-bold transition-colors",
              active
                ? "bg-[#161A22] text-white shadow-sm ring-1 ring-black/20 dark:bg-[#0A2148] dark:text-white dark:ring-primary/70 dark:shadow-[0_0_0_1px_rgba(255,207,1,0.12)]"
                : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export function PaletteMenu({
  paletteId,
  onChange,
}: {
  paletteId: CandlePaletteId;
  onChange: (id: CandlePaletteId) => void;
}) {
  const { resolvedTheme } = useTheme();
  const isLight = resolvedTheme === "light";
  const palette = getCandlePalette(paletteId);
  const paletteColors = isLight ? palette.light : palette.dark;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label="Chart colours"
          title="Chart colours"
          className="inline-flex h-[30px] items-center gap-1.5 rounded-lg border border-line bg-panel-soft px-2 text-muted-foreground transition-colors hover:text-foreground"
        >
          <Palette className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="flex items-center gap-0.5" aria-hidden="true">
            <span
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: paletteColors.up }}
            />
            <span
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: paletteColors.down }}
            />
          </span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        {CANDLE_PALETTES.map((item) => {
          const swatch = isLight ? item.light : item.dark;
          const active = item.id === palette.id;
          return (
            <DropdownMenuItem
              key={item.id}
              onSelect={() => onChange(item.id)}
              className="flex items-center justify-between gap-2"
            >
              <span className="flex items-center gap-2">
                <span className="flex items-center gap-0.5" aria-hidden="true">
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: swatch.up }}
                  />
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: swatch.down }}
                  />
                </span>
                <span>{item.name}</span>
              </span>
              {active ? (
                <Check className="h-3.5 w-3.5 text-brand" aria-hidden="true" />
              ) : null}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

type ChartPanelProps = {
  symbol: string;
  quote: Quote;
  zoomed?: boolean;
  onToggleZoom?: () => void;
  /** "terminal" strips the card chrome for the full-screen trading view. */
  variant?: "card" | "terminal";
  /** Disable chart pan/zoom while a terminal drawer is open. */
  locked?: boolean;
  timeframeLabel?: TimeframeLabel;
  onTimeframeChange?: (label: TimeframeLabel) => void;
  chartSource?: ChartSource;
  onChartSourceChange?: (source: ChartSource) => void;
  paletteId?: CandlePaletteId;
  onPaletteChange?: (id: CandlePaletteId) => void;
  indicatorPrefs?: IndicatorPrefs;
  onIndicatorPrefsChange?: (next: IndicatorPrefs) => void;
  drawings?: ChartDrawing[];
  onDrawingsChange?: (next: ChartDrawing[]) => void;
  drawingTool?: DrawingTool | null;
  onDrawingToolChange?: (tool: DrawingTool | null) => void;
  drawingColor?: DrawingColorId;
  onDrawingColorChange?: (color: DrawingColorId) => void;
  drawingNoteShape?: NoteShape;
  onDrawingNoteShapeChange?: (shape: NoteShape) => void;
};

const NO_DRAWINGS: ChartDrawing[] = [];

function pendingPatch(
  field: "triggerPrice" | "limitPrice" | "stopLoss" | "takeProfit",
  price: number,
): ModifyPendingOrderRequest {
  switch (field) {
    case "triggerPrice":
      return { triggerPrice: price };
    case "limitPrice":
      return { limitPrice: price };
    case "stopLoss":
      return { stopLoss: price };
    case "takeProfit":
      return { takeProfit: price };
  }
}

const fieldLabels: Record<string, string> = {
  stopLoss: "Stop loss",
  takeProfit: "Take profit",
  triggerPrice: "Pending price",
  limitPrice: "Pending limit",
};

function protectionLineLabel(
  position: Position,
  field: "stopLoss" | "takeProfit",
  price: number,
  instrument: Instrument,
  quotes: Quotes,
): ChartLineLabel {
  const pnl = positionPnl(
    position,
    price,
    instrument.contractSize,
    quoteToUsd(instrument, quotes),
  );
  const prefix = field === "takeProfit" ? "TP" : "SL";
  return {
    text: `${prefix} ${formatSignedMoney(pnl)}`,
    tone: "line",
  };
}

function protectionLineTitle(
  position: Position,
  field: "stopLoss" | "takeProfit",
  price: number,
  instrument: Instrument,
  quotes: Quotes,
): string {
  return protectionLineLabel(position, field, price, instrument, quotes).text;
}

function positionEntryLabel(
  position: Position,
  lotsLabel: string,
  quotes: Quotes,
): ChartLineLabel {
  const quote = quotes[position.symbol];
  const instrument = getInstrument(position.symbol);
  const price = quote
    ? position.side === "buy"
      ? quote.bid
      : quote.ask
    : position.openPrice;
  const pnl = quote
    ? positionPnl(
        position,
        price,
        instrument.contractSize,
        quoteToUsd(instrument, quotes),
      )
    : 0;
  const tone: ChartLineLabelTone =
    Math.abs(pnl) < 0.005 ? "neutral" : pnl > 0 ? "profit" : "loss";
  const sideLabel = `${position.side === "buy" ? "BUY" : "SELL"} ${lotsLabel}`;
  const money = formatSignedMoney(pnl);
  return {
    text: `${sideLabel} · ${money}`,
    tone,
    parts: [
      { text: `${sideLabel} · `, tone: "line" },
      { text: money, tone },
    ],
  };
}

export function ChartPanel({
  symbol,
  quote,
  zoomed = false,
  onToggleZoom,
  variant = "card",
  locked = false,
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
}: ChartPanelProps) {
  const instrument = getInstrument(symbol);
  const { quotes } = useMarketData();
  const { positions, pendingOrders } = useAccount();
  const { modifyPosition, modifyPendingOrder, cancelPendingOrder } =
    useExecution();
  const draft = usePendingDraft();
  const marketDraft = useMarketDraft();
  const protection = usePositionProtection();
  const quotesRef = useRef(quotes);
  quotesRef.current = quotes;
  const [localTimeframeLabel, setLocalTimeframeLabel] =
    useState<TimeframeLabel>("5m");
  const [localChartSource, setLocalChartSource] =
    useState<ChartSource>("live");
  const [localPaletteId, setLocalPaletteId] = useLocalStorage<CandlePaletteId>(
    CHART_PALETTE_STORAGE_KEY,
    DEFAULT_CANDLE_PALETTE_ID,
  );
  const [localIndicatorPrefs, setLocalIndicatorPrefs] =
    useLocalStorage<IndicatorPrefs>(INDICATORS_STORAGE_KEY, {});
  const [localDrawingStore, setLocalDrawingStore] =
    useLocalStorage<DrawingStore>(DRAWINGS_STORAGE_KEY, {});
  const [localDrawingColor, setLocalDrawingColor] =
    useLocalStorage<DrawingColorId>(
      DRAWING_COLOR_STORAGE_KEY,
      DEFAULT_DRAWING_COLOR_ID,
    );
  const [localDrawingNoteShape, setLocalDrawingNoteShape] =
    useLocalStorage<NoteShape>(
      DRAWING_NOTE_SHAPE_STORAGE_KEY,
      DEFAULT_NOTE_SHAPE,
    );
  const [localDrawingTool, setLocalDrawingTool] =
    useState<DrawingTool | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{
    id: string;
    label: string;
  } | null>(null);

  const activeTimeframeLabel = timeframeLabel ?? localTimeframeLabel;
  const activeChartSource = chartSource ?? localChartSource;
  const activePaletteId = paletteId ?? localPaletteId;
  const palette = getCandlePalette(activePaletteId);
  const activeIndicatorPrefs = useMemo(
    () => normalizeIndicatorPrefs(indicatorPrefs ?? localIndicatorPrefs),
    [indicatorPrefs, localIndicatorPrefs],
  );
  const normalizedDrawingStore = useMemo(
    () => normalizeDrawingStore(localDrawingStore),
    [localDrawingStore],
  );
  const activeDrawings =
    drawings ?? normalizedDrawingStore[symbol] ?? NO_DRAWINGS;
  const activeDrawingTool =
    drawingTool === undefined ? localDrawingTool : drawingTool;
  const activeDrawingColor =
    drawingColor ?? localDrawingColor ?? DEFAULT_DRAWING_COLOR_ID;
  const activeDrawingNoteShape = getNoteShape(
    drawingNoteShape ?? localDrawingNoteShape,
  );
  const indicatorConfigs = useMemo(
    () => buildIndicatorConfigs(activeIndicatorPrefs),
    [activeIndicatorPrefs],
  );
  const paneIndicatorCount = useMemo(
    () =>
      indicatorConfigs.filter(
        (config) => getIndicatorDefinition(config.id)?.placement === "pane",
      ).length,
    [indicatorConfigs],
  );
  const timeframe =
    timeframes.find((item) => item.label === activeTimeframeLabel) ??
    timeframes[1];

  function handleTimeframeChange(label: TimeframeLabel) {
    if (onTimeframeChange) {
      onTimeframeChange(label);
    } else {
      setLocalTimeframeLabel(label);
    }
  }

  function handleChartSourceChange(next: ChartSource) {
    if (onChartSourceChange) {
      onChartSourceChange(next);
    } else {
      setLocalChartSource(next);
    }
  }

  function handlePaletteChange(next: CandlePaletteId) {
    if (onPaletteChange) {
      onPaletteChange(next);
    } else {
      setLocalPaletteId(next);
    }
  }

  function handleIndicatorPrefsChange(next: IndicatorPrefs) {
    if (onIndicatorPrefsChange) {
      onIndicatorPrefsChange(next);
    } else {
      setLocalIndicatorPrefs(next);
    }
  }

  function handleDrawingToolChange(next: DrawingTool | null) {
    if (onDrawingToolChange) {
      onDrawingToolChange(next);
    } else {
      setLocalDrawingTool(next);
    }
  }

  function handleDrawingColorChange(next: DrawingColorId) {
    if (onDrawingColorChange) {
      onDrawingColorChange(next);
    } else {
      setLocalDrawingColor(next);
    }
  }

  function handleDrawingNoteShapeChange(next: NoteShape) {
    if (onDrawingNoteShapeChange) {
      onDrawingNoteShapeChange(next);
    } else {
      setLocalDrawingNoteShape(next);
    }
  }

  function handleDrawingsChange(next: ChartDrawing[]) {
    if (onDrawingsChange) {
      onDrawingsChange(next);
      return;
    }
    const cleaned = normalizeDrawings(next);
    setLocalDrawingStore((current) => {
      const base = normalizeDrawingStore(current);
      if (cleaned.length === 0) {
        delete base[symbol];
        return base;
      }
      return { ...base, [symbol]: cleaned };
    });
  }

  useEffect(() => {
    if (drawingTool === undefined) {
      setLocalDrawingTool(null);
    }
  }, [symbol, drawingTool]);

  const candles = useMarketCandles({
    symbol,
    lastPrice: quote.bid,
    count: timeframe.count,
    intervalSec: timeframe.seconds,
    volatility: timeframe.volatility,
    granularity: timeframe.granularity,
    source: activeChartSource,
  });
  const historicalLoading =
    activeChartSource === "historical" && candles.loading;
  const historicalUnavailable =
    activeChartSource === "historical" &&
    !candles.loading &&
    !candles.available;

  const activePlacement =
    protection.placement &&
    protection.placement.symbol === symbol &&
    positions.some(
      (position) => position.id === protection.placement?.positionId,
    )
      ? protection.placement
      : null;

  useEffect(() => {
    if (activePlacement && activeDrawingTool) {
      handleDrawingToolChange(null);
    }
  }, [activePlacement, activeDrawingTool]);

  const lines = useMemo<ChartLine[]>(() => {
    const overlays: ChartLine[] = [];
    const currentQuotes = quotesRef.current;

    for (const position of positions) {
      if (position.symbol !== symbol) {
        continue;
      }
      const buy = position.side === "buy";
      const lots = position.lots.toFixed(2);
      overlays.push({
        key: `pos-${position.id}-entry`,
        price: position.openPrice,
        color: buy ? LINE_COLORS.buy : LINE_COLORS.sell,
        title: `${buy ? "BUY" : "SELL"} ${lots}`,
        dotted: true,
        tappable: true,
        plainLabel: true,
        labelForPrice: () =>
          positionEntryLabel(position, lots, quotesRef.current),
        meta: {
          kind: "positionEntry",
          id: position.id,
          side: position.side,
          entryPrice: position.openPrice,
        },
      });
      const editingThisPosition =
        activePlacement?.positionId === position.id;
      if (
        position.stopLoss !== undefined &&
        !(editingThisPosition && activePlacement?.field === "stopLoss")
      ) {
        overlays.push({
          key: `pos-${position.id}-sl`,
          price: position.stopLoss,
          color: LINE_COLORS.stopLoss,
          title: protectionLineTitle(
            position,
            "stopLoss",
            position.stopLoss,
            instrument,
            currentQuotes,
          ),
          plainLabel: true,
          labelForPrice: (nextPrice) =>
            protectionLineLabel(
              position,
              "stopLoss",
              nextPrice,
              instrument,
              quotesRef.current,
            ),
          dotted: true,
          draggable: false,
          holdToDrag: true,
          tappable: true,
          removable: true,
          meta: { kind: "position", id: position.id, field: "stopLoss" },
        });
      }
      if (
        position.takeProfit !== undefined &&
        !(editingThisPosition && activePlacement?.field === "takeProfit")
      ) {
        overlays.push({
          key: `pos-${position.id}-tp`,
          price: position.takeProfit,
          color: LINE_COLORS.takeProfit,
          title: protectionLineTitle(
            position,
            "takeProfit",
            position.takeProfit,
            instrument,
            currentQuotes,
          ),
          plainLabel: true,
          labelForPrice: (nextPrice) =>
            protectionLineLabel(
              position,
              "takeProfit",
              nextPrice,
              instrument,
              quotesRef.current,
            ),
          dotted: true,
          draggable: false,
          holdToDrag: true,
          tappable: true,
          removable: true,
          meta: { kind: "position", id: position.id, field: "takeProfit" },
        });
      }
    }

    if (activePlacement) {
      const target = positions.find(
        (position) => position.id === activePlacement.positionId,
      );
      if (target) {
        const field = activePlacement.field;
        overlays.push({
          key: `pos-${target.id}-starter`,
          price: activePlacement.price,
          color:
            field === "takeProfit"
              ? LINE_COLORS.takeProfit
              : LINE_COLORS.stopLoss,
          title: protectionLineTitle(
            target,
            field,
            activePlacement.price,
            instrument,
            currentQuotes,
          ),
          plainLabel: true,
          labelForPrice: (nextPrice) =>
            protectionLineLabel(
              target,
              field,
              nextPrice,
              instrument,
              quotesRef.current,
            ),
          dotted: true,
          draggable: true,
          meta: { kind: "positionProtection", id: target.id, field },
        });
      }
    }

    for (const order of pendingOrders) {
      if (order.symbol !== symbol) {
        continue;
      }
      const label = pendingOrderLabel(order.type);
      const sideColor =
        pendingOrderSide(order.type) === "buy"
          ? LINE_COLORS.buy
          : LINE_COLORS.sell;
      overlays.push({
        key: `ord-${order.id}-trigger`,
        price: order.triggerPrice,
        color: sideColor,
        title: label,
        dotted: true,
        draggable: true,
        removable: true,
        meta: {
          kind: "pending",
          id: order.id,
          field: "triggerPrice",
        },
      });
      if (isStopLimitType(order.type) && order.limitPrice !== undefined) {
        overlays.push({
          key: `ord-${order.id}-limit`,
          price: order.limitPrice,
          color: sideColor,
          title: `${label} limit`,
          dotted: true,
          draggable: true,
          removable: true,
          meta: {
            kind: "pending",
            id: order.id,
            field: "limitPrice",
          },
        });
      }
      if (order.stopLoss !== undefined) {
        overlays.push({
          key: `ord-${order.id}-sl`,
          price: order.stopLoss,
          color: LINE_COLORS.stopLoss,
          title: `SL ${order.lots.toFixed(2)}`,
          dotted: true,
          draggable: true,
          removable: true,
          meta: { kind: "pending", id: order.id, field: "stopLoss" },
        });
      }
      if (order.takeProfit !== undefined) {
        overlays.push({
          key: `ord-${order.id}-tp`,
          price: order.takeProfit,
          color: LINE_COLORS.takeProfit,
          title: `TP ${order.lots.toFixed(2)}`,
          dotted: true,
          draggable: true,
          removable: true,
          meta: { kind: "pending", id: order.id, field: "takeProfit" },
        });
      }
    }

    if (draft && draft.symbol === symbol) {
      const label = pendingOrderLabel(draft.type);
      const sideColor =
        pendingOrderSide(draft.type) === "buy"
          ? LINE_COLORS.buy
          : LINE_COLORS.sell;
      overlays.push({
        key: "draft-trigger",
        price: draft.triggerPrice,
        color: sideColor,
        title: `${label} preview`,
        dotted: true,
        draggable: true,
        meta: { kind: "draft", field: "triggerPrice" },
      });
      if (isStopLimitType(draft.type) && draft.limitPrice !== undefined) {
        overlays.push({
          key: "draft-limit",
          price: draft.limitPrice,
          color: sideColor,
          title: `${label} limit preview`,
          dotted: true,
          draggable: true,
          meta: { kind: "draft", field: "limitPrice" },
        });
      }
    }

    if (marketDraft && marketDraft.symbol === symbol) {
      const buy = marketDraft.side === "buy";
      overlays.push({
        key: "market-entry",
        price: marketDraft.price,
        color: buy ? LINE_COLORS.buy : LINE_COLORS.sell,
        title: `${buy ? "BUY" : "SELL"} preview`,
        dotted: true,
        draggable: true,
        meta: {
          kind: "marketEntry",
          side: marketDraft.side,
          price: marketDraft.price,
        },
      });
      if (marketDraft.stopLoss !== undefined) {
        overlays.push({
          key: "market-sl",
          price: marketDraft.stopLoss,
          color: LINE_COLORS.stopLoss,
          title: "SL preview",
          dotted: true,
          draggable: true,
          removable: true,
          meta: { kind: "marketProtection", field: "stopLoss" },
        });
      }
      if (marketDraft.takeProfit !== undefined) {
        overlays.push({
          key: "market-tp",
          price: marketDraft.takeProfit,
          color: LINE_COLORS.takeProfit,
          title: "TP preview",
          dotted: true,
          draggable: true,
          removable: true,
          meta: { kind: "marketProtection", field: "takeProfit" },
        });
      }
    }

    return overlays;
  }, [
    positions,
    pendingOrders,
    symbol,
    draft,
    marketDraft,
    activePlacement,
    instrument,
  ]);

  function handleLineTap(meta: ChartLineMeta) {
    if (meta.kind === "positionEntry") {
      openPositionProtectionMenu(meta.id);
    } else if (meta.kind === "position") {
      openPositionProtectionLinePrompt(meta.id, meta.field);
    }
  }

  function handleLineChange(meta: ChartLineMeta, price: number): boolean {
    if (meta.kind === "draft") {
      updatePendingDraftPrice(meta.field, price);
      return true;
    }
    if (meta.kind === "marketProtection") {
      setMarketDraftLevel(meta.field, price);
      return true;
    }
    if (meta.kind === "positionProtection") {
      const target = positions.find((position) => position.id === meta.id);
      if (!target) {
        return false;
      }
      const referencePrice =
        target.side === "buy" ? quote.bid : quote.ask;
      const error = validateProtection(
        target.side,
        referencePrice,
        meta.field === "stopLoss" ? price : target.stopLoss ?? null,
        meta.field === "takeProfit" ? price : target.takeProfit ?? null,
      );
      if (error) {
        toast.error(error);
        return false;
      }
      const targetInstrument = getInstrument(target.symbol);
      const previousPrice =
        activePlacement?.positionId === target.id &&
        activePlacement.field === meta.field
          ? activePlacement.price
          : price;
      setPositionProtectionPlacementPrice(price);
      void modifyPosition(
        target.id,
        meta.field === "stopLoss"
          ? { stopLoss: price }
          : { takeProfit: price },
      ).then((result) => {
        if (!result.ok) {
          setPositionProtectionPlacementPrice(previousPrice);
          toast.error(result.message ?? "The level could not be updated.");
          return;
        }
        clearPositionProtectionPlacement();
        toast.success(`${fieldLabels[meta.field]} updated`, {
          description: protectionLineTitle(
            target,
            meta.field,
            price,
            targetInstrument,
            quotesRef.current,
          ),
        });
      });
      return true;
    }
    if (meta.kind === "position") {
      const target = positions.find((position) => position.id === meta.id);
      if (!target) {
        return false;
      }
      const referencePrice =
        target.side === "buy" ? quote.bid : quote.ask;
      const error = validateProtection(
        target.side,
        referencePrice,
        meta.field === "stopLoss" ? price : target.stopLoss ?? null,
        meta.field === "takeProfit" ? price : target.takeProfit ?? null,
      );
      if (error) {
        toast.error(error);
        return false;
      }
      const targetInstrument = getInstrument(target.symbol);
      void modifyPosition(
        target.id,
        meta.field === "stopLoss"
          ? { stopLoss: price }
          : { takeProfit: price },
      ).then((result) => {
        if (!result.ok) {
          toast.error(result.message ?? "The level could not be updated.");
          return;
        }
        toast.success(`${fieldLabels[meta.field]} updated`, {
          description: protectionLineTitle(
            target,
            meta.field,
            price,
            targetInstrument,
            quotesRef.current,
          ),
        });
      });
      return true;
    }
    if (meta.kind !== "pending") {
      return true;
    }

    void modifyPendingOrder(meta.id, pendingPatch(meta.field, price)).then(
      (result) => {
        if (!result.ok) {
          toast.error(result.message ?? "The level could not be updated.");
          return;
        }
        toast.success(`${fieldLabels[meta.field]} updated`, {
          description: formatPrice(price, instrument.precision),
        });
      },
    );
    return true;
  }

  function handleLineDelete(meta: ChartLineMeta) {
    if (meta.kind === "marketProtection") {
      clearMarketDraftLevel(meta.field);
      return;
    }
    if (
      meta.kind === "draft" ||
      meta.kind === "positionEntry" ||
      meta.kind === "positionProtection" ||
      meta.kind === "marketEntry"
    ) {
      return;
    }

    if (meta.kind === "position") {
      void modifyPosition(
        meta.id,
        meta.field === "stopLoss" ? { stopLoss: null } : { takeProfit: null },
      ).then((result) => {
        if (!result.ok) {
          toast.error(result.message ?? "The level could not be removed.");
          return;
        }
        toast.success(`${fieldLabels[meta.field]} removed`);
      });
      return;
    }

    if (meta.field === "stopLoss" || meta.field === "takeProfit") {
      void modifyPendingOrder(
        meta.id,
        meta.field === "stopLoss" ? { stopLoss: null } : { takeProfit: null },
      ).then((result) => {
        if (!result.ok) {
          toast.error(result.message ?? "The level could not be removed.");
          return;
        }
        toast.success(`${fieldLabels[meta.field]} removed`);
      });
      return;
    }

    const order = pendingOrders.find((item) => item.id === meta.id);
    if (!order) {
      return;
    }
    setPendingDelete({ id: order.id, label: pendingOrderLabel(order.type) });
  }

  function handleDeletePending() {
    if (!pendingDelete) {
      return;
    }
    const target = pendingDelete;
    setPendingDelete(null);
    void cancelPendingOrder(target.id).then((result) => {
      if (!result.ok) {
        toast.error(result.message ?? "The order could not be deleted.");
        return;
      }
      toast.success(`${target.label} deleted`);
    });
  }

  const positive = quote.changePct >= 0;
  const ChangeIcon = positive ? ArrowUpRight : ArrowDownRight;

  const chart = (
    <PriceChart
      candles={candles.candles}
      livePrice={quote.bid}
      live={activeChartSource !== "historical"}
      bid={quote.bid}
      ask={quote.ask}
      precision={instrument.precision}
      intervalSec={timeframe.seconds}
      palette={palette}
      indicators={indicatorConfigs}
      lines={lines}
      onLineChange={handleLineChange}
      onLineDelete={handleLineDelete}
      onLineTap={handleLineTap}
      placementHint={
        activePlacement
          ? `Drag the ${
              activePlacement.field === "takeProfit"
                ? "take profit"
                : "stop loss"
            } line to a price · release to save`
          : null
      }
      onCancelPlacement={
        activePlacement ? clearPositionProtectionPlacement : undefined
      }
      locked={locked}
      fill={variant === "terminal"}
      drawings={activeDrawings}
      drawingTool={activeDrawingTool}
      drawingColor={activeDrawingColor}
      drawingNoteShape={activeDrawingNoteShape}
      drawingScope={symbol}
      zoomScope={symbol}
      onDrawingsChange={handleDrawingsChange}
      onDrawingToolChange={handleDrawingToolChange}
    />
  );

  const historicalNotice = historicalLoading ? (
    <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center p-4">
      <div className="rounded-xl border border-line bg-panel/90 px-4 py-3 text-xs text-muted-foreground shadow-lg backdrop-blur">
        Loading historical data…
      </div>
    </div>
  ) : historicalUnavailable ? (
    <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center p-4">
      <div className="pointer-events-auto max-w-sm rounded-xl border border-line bg-panel/95 p-4 text-center shadow-lg backdrop-blur">
        <p className="text-sm font-bold">
          Historical data coming soon for {symbol}
        </p>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          Provider-imported OHLCV history is not available for this instrument
          yet. The live feed and trading are unaffected.
        </p>
        <button
          type="button"
          onClick={() => handleChartSourceChange("live")}
          className="mt-3 inline-flex h-8 items-center rounded-lg border border-line bg-panel-soft px-3 text-[11px] font-bold text-foreground transition-colors hover:bg-accent/60"
        >
          Back to live chart
        </button>
      </div>
    </div>
  ) : null;

  const chartArea = (
    <div className="relative h-full w-full">
      {chart}
      {historicalNotice}
    </div>
  );

  const deleteDialog = (
    <ConfirmDialog
      open={Boolean(pendingDelete)}
      onOpenChange={(open) => {
        if (!open) {
          setPendingDelete(null);
        }
      }}
      title={
        pendingDelete ? `Delete ${pendingDelete.label}?` : "Delete pending order?"
      }
      confirmLabel="Delete order"
      cancelLabel="Keep order"
      destructive
      onConfirm={handleDeletePending}
      description={
        <span>
          This removes the order from the chart and the pending orders list. No
          position is opened.
        </span>
      }
    />
  );

  if (variant === "terminal") {
    return (
      <>
        <div className="flex h-full min-h-0 flex-col overflow-hidden">
          <div className="min-h-0 flex-1">{chartArea}</div>
        </div>
        {deleteDialog}
      </>
    );
  }

  return (
    <Card className="flex h-full flex-col overflow-hidden">
      <CardHeader className="gap-4 pb-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2.5">
              <span className="grid h-10 w-10 place-items-center rounded-xl border border-line bg-panel-soft">
                <InstrumentIcon
                  symbol={symbol}
                  category={instrument.category}
                  size={26}
                />
              </span>
              <CardTitle className="text-lg">{symbol}</CardTitle>
              <Badge variant="outline" className="text-[9px]">
                {instrument.category}
              </Badge>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {instrument.name}
            </p>

            <div className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="font-mono text-[26px] font-bold leading-none tabular-nums text-foreground">
                {formatPrice(quote.bid, instrument.precision)}
              </span>
              <span
                className={cn(
                  "inline-flex items-center gap-0.5 font-mono text-xs font-bold tabular-nums",
                  positive ? "text-gain" : "text-loss",
                )}
              >
                <ChangeIcon className="h-3.5 w-3.5" aria-hidden="true" />
                {formatSignedPercent(quote.changePct)}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <TimeframeSelector
              value={activeTimeframeLabel}
              onChange={handleTimeframeChange}
            />

            <ChartSourceToggle
              value={activeChartSource}
              onChange={handleChartSourceChange}
            />

            <IndicatorMenu
              prefs={activeIndicatorPrefs}
              onChange={handleIndicatorPrefsChange}
            />

            <DrawingMenu
              tool={activeDrawingTool}
              color={activeDrawingColor}
              noteShape={activeDrawingNoteShape}
              drawingCount={activeDrawings.length}
              onToolChange={handleDrawingToolChange}
              onColorChange={handleDrawingColorChange}
              onNoteShapeChange={handleDrawingNoteShapeChange}
              onClear={() => handleDrawingsChange([])}
            />

            <PaletteMenu
              paletteId={activePaletteId}
              onChange={handlePaletteChange}
            />

            {onToggleZoom ? (
              <button
                type="button"
                onClick={onToggleZoom}
                aria-label={zoomed ? "Exit zoom" : "Zoom trading zone"}
                aria-pressed={zoomed}
                title={zoomed ? "Exit zoom (Esc)" : "Zoom trading zone"}
                className={cn(
                  "inline-flex h-[30px] items-center gap-1.5 rounded-lg border px-2 text-[10px] font-bold transition-colors",
                  zoomed
                    ? "border-primary/40 bg-primary/10 text-brand hover:bg-primary/15"
                    : "border-line bg-panel-soft text-muted-foreground hover:text-foreground",
                )}
              >
                {zoomed ? (
                  <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span className="hidden sm:inline">
                  {zoomed ? "Exit zoom" : "Zoom"}
                </span>
              </button>
            ) : null}
          </div>
        </div>
      </CardHeader>

      <CardContent className="flex flex-1 flex-col px-2 pb-3 sm:px-3">
        <div
          className="relative flex-1"
          style={{
            minHeight: `${300 + Math.min(paneIndicatorCount, 4) * 68}px`,
          }}
        >
          {chartArea}
        </div>
      </CardContent>

      {deleteDialog}
    </Card>
  );
}
