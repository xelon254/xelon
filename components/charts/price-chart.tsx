"use client";

import { useEffect, useRef, useState } from "react";
import { useTheme } from "next-themes";
import { X } from "lucide-react";
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  LineStyle,
  createChart,
  type CandlestickData,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type UTCTimestamp,
} from "lightweight-charts";

import type { Candle } from "@/lib/mock/ohlc";
import type { CandlePalette } from "@/lib/trading/chart-palette";
import type { TradeSide } from "@/lib/trading/types";
import { formatPrice } from "@/lib/utils";

export type ChartLineMeta =
  | { kind: "position"; id: string; field: "stopLoss" | "takeProfit" }
  | {
      kind: "pending";
      id: string;
      field: "triggerPrice" | "limitPrice" | "stopLoss" | "takeProfit";
    }
  | { kind: "draft"; field: "triggerPrice" | "limitPrice" }
  | { kind: "positionEntry"; id: string; side: TradeSide; entryPrice: number }
  | { kind: "marketEntry"; side: TradeSide; price: number }
  | { kind: "marketProtection"; field: "stopLoss" | "takeProfit" };

type AnchorMeta = Extract<
  ChartLineMeta,
  { kind: "positionEntry" | "marketEntry" }
>;

type ProtectionField = "stopLoss" | "takeProfit";

export type ChartLine = {
  key: string;
  price: number;
  color: string;
  title: string;
  dashed?: boolean;
  draggable?: boolean;
  removable?: boolean;
  meta?: ChartLineMeta;
};

type PriceChartProps = {
  candles: Candle[];
  livePrice: number;
  /** Current bid/ask, drawn as horizontal price lines like MT5. */
  bid?: number;
  ask?: number;
  precision: number;
  intervalSec: number;
  palette: CandlePalette;
  lines?: ChartLine[];
  /** Return false to snap the dragged line back to its original price. */
  onLineChange?: (meta: ChartLineMeta, price: number) => boolean | void;
  /** Fired when the user picks Remove from a line's press menu. */
  onLineDelete?: (meta: ChartLineMeta) => void;
};

type OverlayEntry = {
  line: ChartLine;
  api: IPriceLine;
  price: number;
};

type DragState = {
  key: string;
  price: number;
  originalPrice: number;
  anchor: AnchorMeta | null;
  field: ProtectionField | null;
  startX: number;
  startY: number;
  downX: number;
  downY: number;
  moved: boolean;
};

type MenuState = {
  meta: ChartLineMeta;
  x: number;
  y: number;
};

const HIT_RADIUS_PX = 7;
const CLICK_SLOP_PX = 4;
const BID_LINE_COLOR = "#38BDF8";
const ASK_LINE_COLOR = "#EF4444";

function withAlpha(hex: string, alpha: number): string {
  const value = hex.replace("#", "");
  const red = Number.parseInt(value.slice(0, 2), 16);
  const green = Number.parseInt(value.slice(2, 4), 16);
  const blue = Number.parseInt(value.slice(4, 6), 16);
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}

function anchorMetaOf(meta?: ChartLineMeta): AnchorMeta | null {
  if (meta?.kind === "positionEntry" || meta?.kind === "marketEntry") {
    return meta;
  }
  return null;
}

function anchorPriceOf(anchor: AnchorMeta): number {
  return anchor.kind === "positionEntry" ? anchor.entryPrice : anchor.price;
}

function protectionFieldFor(
  anchor: AnchorMeta,
  price: number,
): ProtectionField {
  const takeProfit =
    price > anchorPriceOf(anchor) === (anchor.side === "buy");
  return takeProfit ? "takeProfit" : "stopLoss";
}

function removeLabel(meta: ChartLineMeta): string {
  if (meta.kind === "position") {
    return meta.field === "stopLoss" ? "Remove stop loss" : "Remove take profit";
  }
  if (meta.kind === "pending") {
    if (meta.field === "triggerPrice" || meta.field === "limitPrice") {
      return "Delete order";
    }
    return meta.field === "stopLoss" ? "Remove stop loss" : "Remove take profit";
  }
  if (meta.kind === "marketProtection") {
    return meta.field === "stopLoss" ? "Remove stop loss" : "Remove take profit";
  }
  return "Remove line";
}

export function PriceChart({
  candles,
  livePrice,
  bid,
  ask,
  precision,
  intervalSec,
  palette,
  lines = [],
  onLineChange,
  onLineDelete,
}: PriceChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const lastCandleRef = useRef<Candle | null>(null);
  const fittedIntervalRef = useRef<number | null>(null);
  const overlaysRef = useRef<Map<string, OverlayEntry>>(new Map());
  const bidLineRef = useRef<IPriceLine | null>(null);
  const askLineRef = useRef<IPriceLine | null>(null);
  const draggingRef = useRef<DragState | null>(null);
  const previewLineRef = useRef<IPriceLine | null>(null);
  const precisionRef = useRef(precision);
  const onLineChangeRef = useRef(onLineChange);
  const onLineDeleteRef = useRef(onLineDelete);
  const candlesRef = useRef(candles);
  const [chartVersion, setChartVersion] = useState(0);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const { resolvedTheme } = useTheme();
  const isLight = resolvedTheme === "light";
  const candlesReady = candles.length > 0;

  precisionRef.current = precision;
  onLineChangeRef.current = onLineChange;
  onLineDeleteRef.current = onLineDelete;
  candlesRef.current = candles;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }

    const dark = !isLight;
    const chrome = dark
      ? {
          text: "#8C96AA",
          grid: "rgba(28, 38, 60, 0.65)",
          border: "#1C263C",
          crosshair: "rgba(140, 150, 170, 0.4)",
          labelBackground: "#1C263C",
          priceLine: "rgba(140, 150, 170, 0.45)",
        }
      : {
          text: "#6E6E6E",
          grid: "rgba(10, 10, 10, 0.08)",
          border: "#E4E4E4",
          crosshair: "rgba(110, 110, 110, 0.4)",
          labelBackground: "#E4E4E4",
          priceLine: "rgba(110, 110, 110, 0.5)",
        };
    const candleColors = isLight ? palette.light : palette.dark;

    const chart = createChart(container, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: chrome.text,
        attributionLogo: false,
        fontFamily:
          "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
        fontSize: 10,
      },
      grid: {
        vertLines: {
          color: chrome.grid,
          style: LineStyle.SparseDotted,
        },
        horzLines: {
          color: chrome.grid,
          style: LineStyle.SparseDotted,
        },
      },
      rightPriceScale: {
        borderColor: chrome.border,
        scaleMargins: { top: 0.12, bottom: 0.12 },
      },
      timeScale: {
        borderColor: chrome.border,
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 3,
        barSpacing: 7,
        minBarSpacing: 3,
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: chrome.crosshair,
          labelBackgroundColor: chrome.labelBackground,
        },
        horzLine: {
          color: chrome.crosshair,
          labelBackgroundColor: chrome.labelBackground,
        },
      },
      localization: {
        priceFormatter: (price: number) => formatPrice(price, precision),
      },
    });

    const series = chart.addSeries(CandlestickSeries, {
      upColor: candleColors.up,
      downColor: candleColors.down,
      borderVisible: false,
      wickUpColor: withAlpha(candleColors.up, dark ? 0.75 : 0.65),
      wickDownColor: withAlpha(candleColors.down, dark ? 0.7 : 0.65),
      priceLineVisible: false,
    });

    chartRef.current = chart;
    seriesRef.current = series;
    overlaysRef.current.clear();
    setChartVersion((version) => version + 1);

    function findDraggableAt(y: number) {
      const currentSeries = seriesRef.current;
      if (!currentSeries) {
        return null;
      }
      let best: { entry: OverlayEntry; distance: number } | null = null;
      for (const entry of overlaysRef.current.values()) {
        if (!entry.line.draggable || !entry.line.meta) {
          continue;
        }
        const lineY = currentSeries.priceToCoordinate(entry.price);
        if (lineY === null) {
          continue;
        }
        const distance = Math.abs(lineY - y);
        if (distance <= HIT_RADIUS_PX && (!best || distance < best.distance)) {
          best = { entry, distance };
        }
      }
      return best?.entry ?? null;
    }

    function clearPreview() {
      if (previewLineRef.current) {
        series.removePriceLine(previewLineRef.current);
        previewLineRef.current = null;
      }
    }

    function applyPreview(field: ProtectionField, price: number) {
      const color = field === "takeProfit" ? "#22C55E" : "#EF4444";
      const title = field === "takeProfit" ? "TP" : "SL";
      if (!previewLineRef.current) {
        previewLineRef.current = series.createPriceLine({
          price,
          color,
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title,
        });
        return;
      }
      previewLineRef.current.applyOptions({ price, color, title });
    }

    function handlePointerDown(event: PointerEvent) {
      const currentSeries = seriesRef.current;
      if (!currentSeries) {
        return;
      }
      if (
        event.target instanceof Element &&
        event.target.closest("[data-line-action]")
      ) {
        return;
      }
      setMenu(null);
      const rect = container!.getBoundingClientRect();
      const localY = event.clientY - rect.top;
      const entry = findDraggableAt(localY);
      if (!entry) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      draggingRef.current = {
        key: entry.line.key,
        price: entry.price,
        originalPrice: entry.price,
        anchor: anchorMetaOf(entry.line.meta),
        field: null,
        startX: event.clientX,
        startY: event.clientY,
        downX: event.clientX - rect.left,
        downY: localY,
        moved: false,
      };
      try {
        container!.setPointerCapture(event.pointerId);
      } catch {
        // Synthetic or already-released pointers cannot be captured.
      }
      container!.style.cursor = "grabbing";
    }

    function handlePointerMove(event: PointerEvent) {
      const currentSeries = seriesRef.current;
      if (!currentSeries) {
        return;
      }
      const rect = container!.getBoundingClientRect();
      const y = event.clientY - rect.top;
      const drag = draggingRef.current;
      if (!drag) {
        container!.style.cursor = findDraggableAt(y) ? "ns-resize" : "";
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (
        !drag.moved &&
        Math.abs(event.clientX - drag.startX) < CLICK_SLOP_PX &&
        Math.abs(event.clientY - drag.startY) < CLICK_SLOP_PX
      ) {
        return;
      }
      drag.moved = true;
      const raw = currentSeries.coordinateToPrice(y);
      if (raw === null) {
        return;
      }
      const digits = precisionRef.current;
      const factor = Math.pow(10, digits);
      const next = Math.max(Math.round(raw * factor) / factor, 1 / factor);
      drag.price = next;

      if (drag.anchor) {
        drag.field = protectionFieldFor(drag.anchor, next);
        applyPreview(drag.field, next);
        return;
      }

      const entry = overlaysRef.current.get(drag.key);
      if (entry) {
        entry.price = next;
        entry.api.applyOptions({ price: next });
      }
    }

    function finishDrag(event: PointerEvent) {
      const drag = draggingRef.current;
      if (!drag) {
        return;
      }
      draggingRef.current = null;
      container!.style.cursor = "";
      clearPreview();
      try {
        if (container!.hasPointerCapture(event.pointerId)) {
          container!.releasePointerCapture(event.pointerId);
        }
      } catch {
        // The pointer may already be gone.
      }

      const entry = overlaysRef.current.get(drag.key);

      if (drag.anchor) {
        if (
          drag.moved &&
          drag.field &&
          Math.abs(drag.price - anchorPriceOf(drag.anchor)) > 1e-9
        ) {
          const derived: ChartLineMeta =
            drag.anchor.kind === "positionEntry"
              ? { kind: "position", id: drag.anchor.id, field: drag.field }
              : { kind: "marketProtection", field: drag.field };
          onLineChangeRef.current?.(derived, drag.price);
        }
        return;
      }

      if (!drag.moved) {
        if (entry?.line.removable && entry.line.meta) {
          const width = container!.clientWidth;
          const height = container!.clientHeight;
          setMenu({
            meta: entry.line.meta,
            x: Math.min(Math.max(drag.downX, 12), Math.max(width - 36, 12)),
            y: Math.min(Math.max(drag.downY, 14), Math.max(height - 14, 14)),
          });
        }
        return;
      }

      if (
        entry?.line.meta &&
        Math.abs(drag.price - drag.originalPrice) > 1e-9
      ) {
        const accepted = onLineChangeRef.current?.(entry.line.meta, drag.price);
        if (accepted === false) {
          entry.price = drag.originalPrice;
          entry.api.applyOptions({ price: drag.originalPrice });
        }
      }
    }

    container.addEventListener("pointerdown", handlePointerDown, true);
    container.addEventListener("pointermove", handlePointerMove, true);
    container.addEventListener("pointerup", finishDrag, true);
    container.addEventListener("pointercancel", finishDrag, true);

    return () => {
      container.removeEventListener("pointerdown", handlePointerDown, true);
      container.removeEventListener("pointermove", handlePointerMove, true);
      container.removeEventListener("pointerup", finishDrag, true);
      container.removeEventListener("pointercancel", finishDrag, true);
      draggingRef.current = null;
      previewLineRef.current = null;
      overlaysRef.current.clear();
      bidLineRef.current = null;
      askLineRef.current = null;
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
      lastCandleRef.current = null;
    };
  }, [precision, isLight, palette]);

  const bidPrice = bid ?? livePrice;
  const askPrice = ask ?? livePrice;

  useEffect(() => {
    const series = seriesRef.current;
    if (
      !series ||
      !Number.isFinite(bidPrice) ||
      !Number.isFinite(askPrice) ||
      bidPrice <= 0 ||
      askPrice <= 0
    ) {
      return;
    }
    const hasSpread = askPrice > bidPrice + 1e-9;
    if (!bidLineRef.current) {
      bidLineRef.current = series.createPriceLine({
        price: bidPrice,
        color: BID_LINE_COLOR,
        lineWidth: 1,
        lineStyle: LineStyle.Solid,
        axisLabelVisible: true,
        title: hasSpread ? "BID" : "BID / ASK",
      });
    } else {
      bidLineRef.current.applyOptions({
        price: bidPrice,
        title: hasSpread ? "BID" : "BID / ASK",
      });
    }
    if (hasSpread) {
      if (!askLineRef.current) {
        askLineRef.current = series.createPriceLine({
          price: askPrice,
          color: ASK_LINE_COLOR,
          lineWidth: 1,
          lineStyle: LineStyle.Solid,
          axisLabelVisible: true,
          title: "ASK",
        });
      } else {
        askLineRef.current.applyOptions({ price: askPrice });
      }
    } else if (askLineRef.current) {
      series.removePriceLine(askLineRef.current);
      askLineRef.current = null;
    }
  }, [bidPrice, askPrice, chartVersion]);

  useEffect(() => {
    const series = seriesRef.current;
    if (!series) {
      return;
    }

    for (const entry of overlaysRef.current.values()) {
      series.removePriceLine(entry.api);
    }
    overlaysRef.current.clear();

    for (const line of lines) {
      const api = series.createPriceLine({
        price: line.price,
        color: line.color,
        lineWidth: 1,
        lineStyle: line.dashed ? LineStyle.Dashed : LineStyle.Solid,
        axisLabelVisible: true,
        title: line.title,
      });
      overlaysRef.current.set(line.key, { line, api, price: line.price });
    }
  }, [lines, isLight, chartVersion]);

  useEffect(() => {
    const series = seriesRef.current;
    if (!series || candles.length === 0) {
      return;
    }

    const data: CandlestickData<UTCTimestamp>[] = candles.map((candle) => ({
      time: candle.time as UTCTimestamp,
      open: candle.open,
      high: candle.high,
      low: candle.low,
      close: candle.close,
    }));

    series.setData(data);
    lastCandleRef.current = candles[candles.length - 1];
    // Refitting on every refresh would undo the user's zoom while live
    // candles poll in; only fit when the timeframe changes or on first load.
    if (fittedIntervalRef.current !== intervalSec) {
      fittedIntervalRef.current = intervalSec;
      chartRef.current?.timeScale().fitContent();
    }
  }, [candles, isLight, intervalSec]);

  useEffect(() => {
    const chart = chartRef.current;
    const priceScale = chart?.priceScale("right");
    if (!chart || !priceScale) {
      return;
    }

    const prices = lines
      .map((line) => line.price)
      .filter((price) => Number.isFinite(price) && price > 0);
    if (prices.length === 0) {
      // No order levels: hand the price axis back to candle autoscaling.
      priceScale.setAutoScale(true);
      return;
    }
    if (!candlesReady) {
      return;
    }

    let min = Math.min(...prices);
    let max = Math.max(...prices);
    for (const candle of candlesRef.current) {
      if (candle.low < min) {
        min = candle.low;
      }
      if (candle.high > max) {
        max = candle.high;
      }
    }
    const span = Math.max(max - min, Math.abs(max) * 0.001, 1e-6);
    const pad = span * 0.08;
    priceScale.setAutoScale(false);
    priceScale.setVisibleRange({ from: min - pad, to: max + pad });
  }, [lines, chartVersion, candlesReady]);

  useEffect(() => {
    const series = seriesRef.current;
    const last = lastCandleRef.current;
    if (!series || !last) {
      return;
    }

    const currentBucket =
      Math.floor(Date.now() / 1000 / intervalSec) * intervalSec;

    if (currentBucket > last.time) {
      const next: Candle = {
        time: currentBucket,
        open: last.close,
        high: Math.max(last.close, livePrice),
        low: Math.min(last.close, livePrice),
        close: livePrice,
      };
      lastCandleRef.current = next;
      series.update({
        time: next.time as UTCTimestamp,
        open: next.open,
        high: next.high,
        low: next.low,
        close: next.close,
      });
      return;
    }

    const updated: Candle = {
      ...last,
      close: livePrice,
      high: Math.max(last.high, livePrice),
      low: Math.min(last.low, livePrice),
    };
    lastCandleRef.current = updated;
    series.update({
      time: updated.time as UTCTimestamp,
      open: updated.open,
      high: updated.high,
      low: updated.low,
      close: updated.close,
    });
  }, [livePrice, intervalSec]);

  return (
    <div
      ref={containerRef}
      className="relative h-full min-h-[280px] w-full"
      role="group"
      aria-label="Candlestick price chart. Drag the buy or sell line up or down to set take profit and stop loss. Press a stop or order line, then press the red cross to remove it."
    >
      {menu ? (
        <div
          data-line-action
          className="absolute z-30 -translate-y-1/2"
          style={{ left: menu.x, top: menu.y }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            aria-label={removeLabel(menu.meta)}
            title={removeLabel(menu.meta)}
            onClick={() => {
              onLineDeleteRef.current?.(menu.meta);
              setMenu(null);
            }}
            className="grid h-6 w-6 place-items-center rounded-full bg-loss text-background shadow-[0_2px_10px_rgba(0,0,0,0.45)] transition-transform hover:scale-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="h-3.5 w-3.5" strokeWidth={3} aria-hidden="true" />
          </button>
        </div>
      ) : null}
    </div>
  );
}
