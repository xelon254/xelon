"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Badge } from "@/components/ui/badge";

import { useAccount } from "@/lib/hooks/use-account";
import { useLocalStorage } from "@/lib/hooks/use-local-storage";
import { useMarketData } from "@/lib/hooks/use-market-data";
import { isKnownSymbol } from "@/lib/mock/markets";
import {
  CHART_PALETTE_STORAGE_KEY,
  DEFAULT_CANDLE_PALETTE_ID,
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
  normalizeIndicatorPrefs,
  type IndicatorPrefs,
} from "@/lib/trading/indicators";
import {
  clearPositionProtectionPlacement,
  getPositionProtectionSnapshot,
} from "@/lib/trading/position-protection";
import { cn } from "@/lib/utils";
import { AccountSummary } from "./account-summary";
import {
  ChartPanel,
  type ChartSource,
  type TimeframeLabel,
} from "./chart-panel";
import { DashboardSkeleton } from "./dashboard-skeleton";
import { OpenPositions } from "./open-positions";
import { PendingOrders } from "./pending-orders";
import { PositionProtectionDialog } from "./position-protection-dialog";
import { QuickTrade } from "./quick-trade";
import { TradingTerminal } from "./trading-terminal";
import { Watchlist } from "./watchlist";

const FALLBACK_SYMBOL = "XAUUSD";
const NO_DRAWINGS: ChartDrawing[] = [];

export function DashboardView() {
  const { quotes, mode } = useMarketData();
  const { ready } = useAccount();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [booted, setBooted] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const [timeframeLabel, setTimeframeLabel] = useState<TimeframeLabel>("5m");
  const [chartSource, setChartSource] = useState<ChartSource>("live");
  const [paletteId, setPaletteId] = useLocalStorage<CandlePaletteId>(
    CHART_PALETTE_STORAGE_KEY,
    DEFAULT_CANDLE_PALETTE_ID,
  );
  const [indicatorPrefs, setIndicatorPrefs] = useLocalStorage<IndicatorPrefs>(
    INDICATORS_STORAGE_KEY,
    {},
  );
  const [drawingStore, setDrawingStore] = useLocalStorage<DrawingStore>(
    DRAWINGS_STORAGE_KEY,
    {},
  );
  const [drawingColor, setDrawingColor] = useLocalStorage<DrawingColorId>(
    DRAWING_COLOR_STORAGE_KEY,
    DEFAULT_DRAWING_COLOR_ID,
  );
  const [drawingNoteShape, setDrawingNoteShape] = useLocalStorage<NoteShape>(
    DRAWING_NOTE_SHAPE_STORAGE_KEY,
    DEFAULT_NOTE_SHAPE,
  );
  const [drawingTool, setDrawingTool] = useState<DrawingTool | null>(null);
  const normalizedIndicatorPrefs = useMemo(
    () => normalizeIndicatorPrefs(indicatorPrefs),
    [indicatorPrefs],
  );
  const normalizedDrawingStore = useMemo(
    () => normalizeDrawingStore(drawingStore),
    [drawingStore],
  );

  function handleIndicatorPrefsChange(next: IndicatorPrefs) {
    setIndicatorPrefs(normalizeIndicatorPrefs(next));
  }

  function handleDrawingsChange(next: ChartDrawing[]) {
    const cleaned = normalizeDrawings(next);
    setDrawingStore((current) => {
      const base = normalizeDrawingStore(current);
      if (cleaned.length === 0) {
        delete base[selectedSymbol];
        return base;
      }
      return { ...base, [selectedSymbol]: cleaned };
    });
  }

  useEffect(() => {
    const timer = window.setTimeout(() => setBooted(true), 600);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!zoomed) {
      return;
    }
    const previousBodyOverflow = document.body.style.overflow;
    const previousHtmlOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        setZoomed(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousBodyOverflow;
      document.documentElement.style.overflow = previousHtmlOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [zoomed]);

  const symbolParam = searchParams.get("symbol");
  const selectedSymbol = isKnownSymbol(symbolParam)
    ? (symbolParam as string)
    : FALLBACK_SYMBOL;
  const query = searchParams.get("q") ?? "";
  const quote = quotes[selectedSymbol];
  const activeDrawings = normalizedDrawingStore[selectedSymbol] ?? NO_DRAWINGS;

  useEffect(() => {
    setDrawingTool(null);
  }, [selectedSymbol, zoomed]);

  useEffect(() => {
    const snapshot = getPositionProtectionSnapshot();
    if (
      snapshot.placement &&
      snapshot.placement.symbol !== selectedSymbol
    ) {
      clearPositionProtectionPlacement();
    }
  }, [selectedSymbol]);

  function setParams(next: { symbol?: string | null; q?: string | null }) {
    const params = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(next)) {
      if (value === null || value === "") {
        params.delete(key);
      } else {
        params.set(key, value);
      }
    }
    const suffix = params.toString();
    router.replace(suffix ? `/dashboard?${suffix}` : "/dashboard", {
      scroll: false,
    });
  }

  if (!booted || !ready || !quote) {
    return <DashboardSkeleton />;
  }

  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Dashboard</p>
          <h1 className="mt-1.5 text-2xl font-bold tracking-tight sm:text-[28px]">
            Your trading overview
          </h1>
          <p className="mt-1 text-[13px] text-muted-foreground">
            {mode === "live" ? "Live account" : "Practice account"}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-bold",
              mode === "live"
                ? "border-gain/60 bg-gain/10 text-gain shadow-[0_0_0_1px_hsl(var(--gain)/0.25),0_0_18px_hsl(var(--gain)/0.4)]"
                : "border-line bg-panel text-muted-foreground",
            )}
          >
            <span
              className={cn(
                "h-1.5 w-1.5 animate-pulse-dot rounded-full",
                mode === "live"
                  ? "bg-gain shadow-[0_0_8px_hsl(var(--gain)/0.9)]"
                  : "bg-muted-foreground",
              )}
            />
            {mode === "live" ? "Live feed" : "Practice feed"}
          </span>
          <Badge variant="outline" className="text-[9px]">
            USD
          </Badge>
        </div>
      </div>

      <AccountSummary />

      <div className="grid gap-4 xl:gap-5 xl:grid-cols-12">
        <div className="xl:col-span-8">
          <ChartPanel
            symbol={selectedSymbol}
            quote={quote}
            timeframeLabel={timeframeLabel}
            onTimeframeChange={setTimeframeLabel}
            chartSource={chartSource}
            onChartSourceChange={setChartSource}
            paletteId={paletteId}
            onPaletteChange={setPaletteId}
            indicatorPrefs={normalizedIndicatorPrefs}
            onIndicatorPrefsChange={handleIndicatorPrefsChange}
            drawings={activeDrawings}
            onDrawingsChange={handleDrawingsChange}
            drawingTool={drawingTool}
            onDrawingToolChange={setDrawingTool}
            drawingColor={drawingColor}
            onDrawingColorChange={setDrawingColor}
            drawingNoteShape={getNoteShape(drawingNoteShape)}
            onDrawingNoteShapeChange={setDrawingNoteShape}
            zoomed={zoomed}
            onToggleZoom={() => setZoomed(true)}
          />
        </div>
        <div className="xl:col-span-4">
          <QuickTrade symbol={selectedSymbol} quote={quote} />
        </div>
        <div className="xl:col-span-7">
          <Watchlist
            quotes={quotes}
            selectedSymbol={selectedSymbol}
            onSelect={(symbol) => setParams({ symbol })}
            query={query}
            onClearQuery={() => setParams({ q: null })}
          />
        </div>
        <div className="space-y-4 xl:col-span-5 xl:space-y-5">
          <OpenPositions
            activeSymbol={selectedSymbol}
            onSelectSymbol={(symbol) => setParams({ symbol })}
          />
          <PendingOrders />
        </div>
      </div>

      {zoomed ? (
        <TradingTerminal
          symbol={selectedSymbol}
          quote={quote}
          quotes={quotes}
          timeframeLabel={timeframeLabel}
          onTimeframeChange={setTimeframeLabel}
          chartSource={chartSource}
          onChartSourceChange={setChartSource}
          paletteId={paletteId}
          onPaletteChange={setPaletteId}
          indicatorPrefs={normalizedIndicatorPrefs}
          onIndicatorPrefsChange={handleIndicatorPrefsChange}
          drawings={activeDrawings}
          onDrawingsChange={handleDrawingsChange}
          drawingTool={drawingTool}
          onDrawingToolChange={setDrawingTool}
          drawingColor={drawingColor}
          onDrawingColorChange={setDrawingColor}
          drawingNoteShape={getNoteShape(drawingNoteShape)}
          onDrawingNoteShapeChange={setDrawingNoteShape}
          onSelectSymbol={(symbol) => setParams({ symbol })}
          onExit={() => setZoomed(false)}
        />
      ) : null}

      <PositionProtectionDialog />

      <p className="px-1 text-[10px] leading-relaxed text-muted-foreground">
        {mode === "live"
          ? "Live account — prices stream continuously and orders execute server-side. Nothing here is investment advice. Trading involves significant risk."
          : "Practice account — balances and trades use virtual funds. Nothing here is investment advice. Trading involves significant risk."}
      </p>
    </div>
  );
}