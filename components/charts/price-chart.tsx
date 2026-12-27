"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useTheme } from "next-themes";
import { X } from "lucide-react";
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  type CandlestickData,
  type HistogramData,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type LineData,
  type UTCTimestamp,
} from "lightweight-charts";

import type { Candle } from "@/lib/mock/ohlc";
import type { CandlePalette } from "@/lib/trading/chart-palette";
import {
  computeIndicators,
  type ComputedPlot,
  type IndicatorConfig,
  type IndicatorId,
} from "@/lib/trading/indicators";
import type { TradeSide } from "@/lib/trading/types";
import { cn, formatPrice } from "@/lib/utils";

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
  width?: 1 | 2 | 3 | 4;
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
  indicators?: IndicatorConfig[];
  lines?: ChartLine[];
  /** Return false to snap the dragged line back to its original price. */
  onLineChange?: (meta: ChartLineMeta, price: number) => boolean | void;
  /** Fired when the user picks Remove from a line's press menu. */
  onLineDelete?: (meta: ChartLineMeta) => void;
  /** Freeze chart pan/zoom (drawer open) while keeping line dragging active. */
  locked?: boolean;
  /** Fill the parent height without the card's minimum height. */
  fill?: boolean;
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
// Bid line green, Ask line red.
const BID_LINE_COLOR = "#00FF00";
const ASK_LINE_COLOR = "#FF0000";
// MT5 stop levels (SL/TP previews): Red / Lime.
const STOP_LINE_COLOR = "#FF0000";
const TARGET_LINE_COLOR = "#00FF00";

const NO_INDICATORS: IndicatorConfig[] = [];

type IndicatorSeriesBinding =
  | { api: ISeriesApi<"Line"> }
  | { api: ISeriesApi<"Histogram"> };

function priceFormatFor(precision: number) {
  const safePrecision = Math.min(8, Math.max(0, Math.round(precision)));
  return {
    type: "custom" as const,
    formatter: (value: number) => formatPrice(value, safePrecision),
    minMove: Math.pow(10, -safePrecision),
  };
}

function panePrecisionFor(id: IndicatorId, pricePrecision: number): number {
  if (id === "rsi" || id === "stochastic") {
    return 1;
  }
  return pricePrecision;
}

function indicatorPlotKey(id: IndicatorId, plotKey: string): string {
  return `${id}:${plotKey}`;
}

function indicatorPlotColor(plot: ComputedPlot, isLight: boolean): string {
  return (
    (isLight ? plot.color?.light : plot.color?.dark) ??
    (isLight ? "#6B7280" : "#9CA3AF")
  );
}

function formatLegendValue(
  id: IndicatorId,
  value: number,
  precision: number,
): string {
  if (id === "rsi" || id === "stochastic") {
    return value.toFixed(1);
  }
  return value.toFixed(Math.min(8, Math.max(0, precision)));
}

function mergeLiveCandle(
  candles: Candle[],
  livePrice: number,
  intervalSec: number,
): Candle[] {
  if (
    candles.length === 0 ||
    !Number.isFinite(livePrice) ||
    livePrice <= 0
  ) {
    return candles;
  }
  const last = candles[candles.length - 1];
  const currentBucket =
    Math.floor(Date.now() / 1000 / intervalSec) * intervalSec;
  if (currentBucket > last.time) {
    return [
      ...candles,
      {
        time: currentBucket,
        open: last.close,
        high: Math.max(last.close, livePrice),
        low: Math.min(last.close, livePrice),
        close: livePrice,
      },
    ];
  }
  return [
    ...candles.slice(0, -1),
    {
      ...last,
      close: livePrice,
      high: Math.max(last.high, livePrice),
      low: Math.min(last.low, livePrice),
    },
  ];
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
  indicators = NO_INDICATORS,
  lines = [],
  onLineChange,
  onLineDelete,
  locked = false,
  fill = false,
}: PriceChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const lastCandleRef = useRef<Candle | null>(null);
  const fittedIntervalRef = useRef<number | null>(null);
  const overlaysRef = useRef<Map<string, OverlayEntry>>(new Map());
  const indicatorSeriesRef = useRef<Map<string, IndicatorSeriesBinding>>(
    new Map(),
  );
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
  const [fontsReady, setFontsReady] = useState(false);
  const { resolvedTheme } = useTheme();
  const isLight = resolvedTheme === "light";
  const candlesReady = candles.length > 0;

  const effectiveCandles = useMemo(
    () => mergeLiveCandle(candles, livePrice, intervalSec),
    [candles, livePrice, intervalSec],
  );
  const computedIndicators = useMemo(
    () => computeIndicators(effectiveCandles, indicators),
    [effectiveCandles, indicators],
  );
  const computedIndicatorsRef = useRef(computedIndicators);
  computedIndicatorsRef.current = computedIndicators;
  const indicatorStructureKey = useMemo(
    () => indicators.map((indicator) => indicator.id).join("|"),
    [indicators],
  );
  const legendEntries = useMemo(() => {
    const colors = isLight ? palette.light : palette.dark;
    return computedIndicators.map((indicator) => ({
      id: indicator.id,
      title: indicator.title,
      placement: indicator.placement,
      multiPlot: indicator.plots.length > 1,
      values: indicator.plots.map((plot) => {
        const latest = plot.points[plot.points.length - 1];
        const value = latest ? latest.value : null;
        const color =
          plot.kind === "histogram"
            ? value !== null && value < 0
              ? colors.down
              : colors.up
            : indicatorPlotColor(plot, isLight);
        return { key: plot.key, label: plot.label, color, value };
      }),
    }));
  }, [computedIndicators, isLight, palette]);

  precisionRef.current = precision;
  onLineChangeRef.current = onLineChange;
  onLineDeleteRef.current = onLineDelete;
  candlesRef.current = candles;

  useEffect(() => {
    let cancelled = false;
    if (typeof document === "undefined" || !document.fonts) {
      setFontsReady(true);
      return;
    }
    document.fonts
      .load('700 11px "Overpass Mono"')
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) {
          setFontsReady(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !fontsReady) {
      return;
    }

    const dark = !isLight;
    const chrome = dark
      ? {
          text: "#C8D2E4",
          grid: "rgba(38, 52, 82, 0.7)",
          border: "#263350",
          crosshair: "rgba(200, 210, 228, 0.5)",
          labelBackground: "#263350",
          priceLine: "rgba(200, 210, 228, 0.55)",
        }
      : {
          text: "#454545",
          grid: "rgba(10, 10, 10, 0.1)",
          border: "#D4D4D4",
          crosshair: "rgba(69, 69, 69, 0.45)",
          labelBackground: "#D4D4D4",
          priceLine: "rgba(69, 69, 69, 0.55)",
        };
    const candleColors = isLight ? palette.light : palette.dark;

    const chart = createChart(container, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: chrome.text,
        attributionLogo: false,
        fontFamily:
          "'Overpass Mono', 'GeistSans', 'GeistSans Fallback', ui-sans-serif, sans-serif",
        fontSize: 11,
        panes: {
          enableResize: true,
          separatorColor: chrome.border,
          separatorHoverColor: isLight
            ? "rgba(10, 10, 10, 0.08)"
            : "rgba(200, 210, 228, 0.12)",
        },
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
    });

    const series = chart.addSeries(CandlestickSeries, {
      upColor: candleColors.up,
      downColor: candleColors.down,
      borderVisible: true,
      borderUpColor: candleColors.up,
      borderDownColor: candleColors.down,
      wickUpColor: candleColors.up,
      wickDownColor: candleColors.down,
      priceLineVisible: false,
      priceFormat: priceFormatFor(precision),
    });

    chartRef.current = chart;
    seriesRef.current = series;
    overlaysRef.current.clear();
    indicatorSeriesRef.current.clear();
    fittedIntervalRef.current = null;
    setChartVersion((version) => version + 1);

    function findDraggableAt(y: number) {
      const currentSeries = seriesRef.current;
      if (!currentSeries) {
        return null;
      }
      const mainPaneHeight = chart.panes()[0]?.getHeight();
      if (mainPaneHeight !== undefined && y > mainPaneHeight) {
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
      const color = field === "takeProfit" ? TARGET_LINE_COLOR : STOP_LINE_COLOR;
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
      const mainPaneHeight = chart.panes()[0]?.getHeight();
      if (mainPaneHeight !== undefined && y > mainPaneHeight) {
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
      indicatorSeriesRef.current.clear();
      bidLineRef.current = null;
      askLineRef.current = null;
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
      lastCandleRef.current = null;
    };
  }, [precision, isLight, palette, fontsReady]);

  const bidPrice = bid ?? livePrice;
  const askPrice = ask ?? livePrice;

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) {
      return;
    }
    chart.applyOptions({
      handleScroll: !locked,
      handleScale: !locked,
    });
  }, [locked, chartVersion]);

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
    if (!bidLineRef.current) {
      bidLineRef.current = series.createPriceLine({
        price: bidPrice,
        color: BID_LINE_COLOR,
        lineWidth: 1,
        lineStyle: LineStyle.Solid,
        axisLabelVisible: true,
        title: "",
      });
    } else {
      bidLineRef.current.applyOptions({ price: bidPrice });
    }
    if (!askLineRef.current) {
      askLineRef.current = series.createPriceLine({
        price: askPrice,
        color: ASK_LINE_COLOR,
        lineWidth: 1,
        lineStyle: LineStyle.Solid,
        axisLabelVisible: true,
        title: "",
      });
    } else {
      askLineRef.current.applyOptions({ price: askPrice });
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
        lineWidth: line.width ?? 1,
        lineStyle: line.dashed ? LineStyle.Dashed : LineStyle.Solid,
        axisLabelVisible: true,
        title: line.title,
      });
      overlaysRef.current.set(line.key, { line, api, price: line.price });
    }
  }, [lines, isLight, chartVersion]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) {
      return;
    }

    for (const binding of indicatorSeriesRef.current.values()) {
      try {
        chart.removeSeries(binding.api);
      } catch {
        // The series may already be gone with its pane.
      }
    }
    indicatorSeriesRef.current.clear();

    const remainingPanes = chart.panes().length;
    if (remainingPanes > 1) {
      for (let index = remainingPanes - 1; index >= 1; index -= 1) {
        try {
          chart.removePane(index);
        } catch {
          // Empty panes normally clean themselves up when their last series goes.
        }
      }
    }

    const mainPriceFormat = priceFormatFor(precision);
    const levelColor = isLight ? "rgba(69, 69, 69, 0.45)" : "rgba(200, 210, 228, 0.4)";
    const paletteColors = isLight ? palette.light : palette.dark;
    const currentIndicators = computedIndicatorsRef.current;
    let nextPaneIndex = 1;

    for (const indicator of currentIndicators) {
      const paneIndex = indicator.placement === "pane" ? nextPaneIndex++ : 0;
      const fixedRange = indicator.fixedRange;
      const autoscaleOptions = fixedRange
        ? {
            autoscaleInfoProvider: () => ({
              priceRange: { minValue: fixedRange.min, maxValue: fixedRange.max },
            }),
          }
        : {};
      const priceFormat =
        indicator.placement === "overlay"
          ? mainPriceFormat
          : priceFormatFor(panePrecisionFor(indicator.id, precision));
      let levelHost: ISeriesApi<"Line"> | ISeriesApi<"Histogram"> | null = null;

      for (const plot of indicator.plots) {
        if (plot.kind === "histogram") {
          const api = chart.addSeries(
            HistogramSeries,
            {
              color: paletteColors.up,
              base: 0,
              priceLineVisible: false,
              lastValueVisible: false,
              priceScaleId: "right",
              priceFormat,
              ...autoscaleOptions,
            },
            paneIndex,
          );
          indicatorSeriesRef.current.set(
            indicatorPlotKey(indicator.id, plot.key),
            { api },
          );
          if (!levelHost) {
            levelHost = api;
          }
          continue;
        }

        const api = chart.addSeries(
          LineSeries,
          {
            color: indicatorPlotColor(plot, isLight),
            lineWidth: plot.width ?? 2,
            lineStyle: plot.dashed ? LineStyle.Dashed : LineStyle.Solid,
            priceLineVisible: false,
            lastValueVisible: false,
            crosshairMarkerVisible: false,
            priceScaleId: "right",
            priceFormat,
            ...autoscaleOptions,
          },
          paneIndex,
        );
        indicatorSeriesRef.current.set(
          indicatorPlotKey(indicator.id, plot.key),
          { api },
        );
        if (!levelHost) {
          levelHost = api;
        }
      }

      if (indicator.levels && levelHost) {
        for (const level of indicator.levels) {
          levelHost.createPriceLine({
            price: level.value,
            color: levelColor,
            lineWidth: 1,
            lineStyle: LineStyle.Dotted,
            axisLabelVisible: true,
            title: "",
          });
        }
      }
    }

    const panes = chart.panes();
    const total = panes.length;
    panes.forEach((pane, index) => {
      pane.setStretchFactor(index === 0 ? (total > 1 ? 3 : 1) : 1);
    });
  }, [indicatorStructureKey, chartVersion]);

  useEffect(() => {
    const bindings = indicatorSeriesRef.current;
    const colors = isLight ? palette.light : palette.dark;
    for (const indicator of computedIndicators) {
      for (const plot of indicator.plots) {
        const binding = bindings.get(indicatorPlotKey(indicator.id, plot.key));
        if (!binding) {
          continue;
        }
        if (plot.kind === "histogram") {
          const data: HistogramData<UTCTimestamp>[] = plot.points.map((point) => ({
            time: point.time as UTCTimestamp,
            value: point.value,
            color: point.value < 0 ? colors.down : colors.up,
          }));
          (binding.api as ISeriesApi<"Histogram">).setData(data);
        } else {
          const data: LineData<UTCTimestamp>[] = plot.points.map((point) => ({
            time: point.time as UTCTimestamp,
            value: point.value,
          }));
          (binding.api as ISeriesApi<"Line">).setData(data);
        }
      }
    }
  }, [computedIndicators, chartVersion, isLight, palette]);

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
  }, [candles, isLight, intervalSec, chartVersion]);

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
      className={cn(
        "relative h-full w-full",
        fill ? "min-h-0" : "min-h-[280px]",
      )}
      role="group"
      aria-label="Candlestick price chart"
    >
      {legendEntries.length > 0 ? (
        <div className="pointer-events-none absolute left-2 top-1.5 z-10 flex max-w-[calc(100%-72px)] select-none flex-col items-start gap-1">
          {legendEntries.map((entry) => (
            <div
              key={entry.id}
              className="inline-flex max-w-full flex-wrap items-center gap-x-2 gap-y-0.5 rounded-md border border-line/50 bg-background/70 px-1.5 py-0.5 font-mono text-[9px] font-bold leading-4 text-foreground backdrop-blur-sm sm:text-[10px]"
            >
              <span
                className={cn(
                  "whitespace-nowrap uppercase tracking-wide",
                  entry.placement === "pane" && "text-primary",
                )}
              >
                {entry.title}
              </span>
              {entry.values.map((valueEntry) => (
                <span
                  key={valueEntry.key}
                  className="inline-flex items-center gap-1 whitespace-nowrap tabular-nums"
                >
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{ backgroundColor: valueEntry.color }}
                  />
                  {entry.multiPlot ? (
                    <span className="text-muted-foreground">
                      {valueEntry.label}
                    </span>
                  ) : null}
                  <span>
                    {valueEntry.value === null
                      ? "--"
                      : formatLegendValue(
                          entry.id,
                          valueEntry.value,
                          panePrecisionFor(entry.id, precision),
                        )}
                  </span>
                </span>
              ))}
            </div>
          ))}
        </div>
      ) : null}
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
