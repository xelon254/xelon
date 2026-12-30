"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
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
  type IPriceScaleApi,
  type ISeriesApi,
  type LineData,
  type LogicalRange,
  type UTCTimestamp,
} from "lightweight-charts";

import type { Candle } from "@/lib/mock/ohlc";
import type { CandlePalette } from "@/lib/trading/chart-palette";
import {
  readChartZoom,
  subscribeChartZoom,
  updateChartZoom,
  type ChartZoomPatch,
  type ChartZoomRange,
  type ChartZoomState,
} from "@/lib/trading/chart-zoom";
import {
  DEFAULT_DRAWING_COLOR_ID,
  DEFAULT_NOTE_SHAPE,
  MAX_DRAWINGS_PER_SYMBOL,
  MAX_NOTE_LENGTH,
  makeDrawingId,
  type ChartDrawing,
  type DrawingColorId,
  type DrawingPoint,
  type DrawingTool,
  type NoteShape,
} from "@/lib/trading/drawings";
import {
  computeIndicators,
  type ComputedPlot,
  type IndicatorConfig,
  type IndicatorId,
} from "@/lib/trading/indicators";
import type { TradeSide } from "@/lib/trading/types";
import { cn, formatPrice } from "@/lib/utils";
import {
  ChartDrawingsPrimitive,
  chartXToTime,
  hitTestChartDrawing,
  type DrawingTimeAxis,
  type PlainLineLabel,
} from "./chart-drawings-primitive";
import { ChartSquareGridPrimitive } from "./chart-grid-primitive";

export type ChartLineMeta =
  | { kind: "position"; id: string; field: "stopLoss" | "takeProfit" }
  | { kind: "positionProtection"; id: string; field: "stopLoss" | "takeProfit" }
  | {
      kind: "pending";
      id: string;
      field: "triggerPrice" | "limitPrice" | "stopLoss" | "takeProfit";
    }
  | { kind: "draft"; field: "triggerPrice" | "limitPrice" }
  | { kind: "positionEntry"; id: string; side: TradeSide; entryPrice: number }
  | { kind: "marketEntry"; side: TradeSide; price: number }
  | { kind: "marketProtection"; field: "stopLoss" | "takeProfit" };

type AnchorMeta = Extract<ChartLineMeta, { kind: "marketEntry" }>;

type ProtectionField = "stopLoss" | "takeProfit";

export type ChartLineLabelTone = "line" | "profit" | "loss" | "neutral";

export type ChartLineLabelPart = {
  text: string;
  tone?: ChartLineLabelTone;
};

export type ChartLineLabel = {
  text: string;
  tone?: ChartLineLabelTone;
  /** Optional per-run tones; when set, these override text/tone for drawing. */
  parts?: readonly ChartLineLabelPart[];
};

export type ChartLine = {
  key: string;
  price: number;
  color: string;
  title: string;
  dotted?: boolean;
  width?: 1 | 2 | 3 | 4;
  draggable?: boolean;
  /** Hold the line briefly before dragging, so taps never move it. */
  holdToDrag?: boolean;
  tappable?: boolean;
  removable?: boolean;
  /** Draw a small unboxed label above the line instead of boxed titles. */
  plainLabel?: boolean;
  labelText?: string;
  labelTone?: ChartLineLabelTone;
  labelForPrice?: (price: number) => ChartLineLabel;
  titleForPrice?: (price: number) => string;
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
  /** Fired when the user taps a tappable line (e.g. an open-position entry). */
  onLineTap?: (meta: ChartLineMeta) => void;
  /** Fired when the user picks Remove from a line's press menu. */
  onLineDelete?: (meta: ChartLineMeta) => void;
  /** Instruction shown while a position TP/SL starter line is active. */
  placementHint?: string | null;
  onCancelPlacement?: () => void;
  /** Freeze chart pan/zoom (drawer open) while keeping line dragging active. */
  locked?: boolean;
  /** Draw the streaming bid/ask lines and merge livePrice into the last bar. */
  live?: boolean;
  /** Fill the parent height without the card's minimum height. */
  fill?: boolean;
  drawings?: ChartDrawing[];
  drawingTool?: DrawingTool | null;
  drawingColor?: DrawingColorId;
  drawingNoteShape?: NoteShape;
  /** Changing this resets in-progress drawing state (e.g. symbol switch). */
  drawingScope?: string;
  /** Per-symbol device storage key for retained horizontal/vertical zoom. */
  zoomScope?: string;
  onDrawingsChange?: (next: ChartDrawing[]) => void;
  onDrawingToolChange?: (tool: DrawingTool | null) => void;
};

type PendingNoteState = {
  point: DrawingPoint;
  left: number;
  top: number;
  noteShape: NoteShape;
};

type DraftDrawingState = {
  type: "trend" | "ray" | "rectangle";
  start: DrawingPoint;
  current: DrawingPoint;
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
  downX: number;
  downY: number;
  pointerDown: boolean;
  moved: boolean;
  stage: "first" | "second";
};

type DrawingDragState = {
  kind: "handle" | "move";
  drawingId: string;
  handleIndex: number | null;
  original: ChartDrawing;
  current: ChartDrawing;
  startPrice: number;
  startTime: number;
  downX: number;
  downY: number;
  startClientX: number;
  startClientY: number;
  moved: boolean;
};

type DrawingMenuState = {
  id: string;
  x: number;
  y: number;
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
  draggable: boolean;
  holdTimer: number | null;
  longPressed: boolean;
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
const HOLD_DRAG_MS = 420;
// Bid line forest green (matches candle up color), Ask line red.
const BID_LINE_COLOR = "#228B22";
const ASK_LINE_COLOR = "#FF0000";
// MT5 stop levels (SL/TP previews): Red / forest green like the candles.
const STOP_LINE_COLOR = "#FF0000";
const TARGET_LINE_COLOR = "#228B22";

const LABEL_TONE_COLORS: Record<
  Exclude<ChartLineLabelTone, "line">,
  { light: string; dark: string }
> = {
  profit: { light: "#085DBF", dark: "#52A8FF" },
  loss: { light: "#C31D1D", dark: "#FF3D3D" },
  neutral: { light: "#333333", dark: "#D3D9E4" },
};

function resolveLineLabelColor(
  tone: ChartLineLabelTone | undefined,
  lineColor: string,
  isLight: boolean,
): string {
  if (!tone || tone === "line") {
    return lineColor;
  }
  return isLight ? LABEL_TONE_COLORS[tone].light : LABEL_TONE_COLORS[tone].dark;
}

function syncPlainLabels(
  primitive: ChartDrawingsPrimitive | null,
  overlays: Map<string, OverlayEntry>,
  isLight: boolean,
): void {
  if (!primitive) {
    return;
  }
  const labels: PlainLineLabel[] = [];
  for (const entry of overlays.values()) {
    if (!entry.line.plainLabel) {
      continue;
    }
    const resolved: ChartLineLabel = entry.line.labelForPrice
      ? entry.line.labelForPrice(entry.price)
      : {
          text: entry.line.labelText ?? entry.line.title,
          tone: entry.line.labelTone,
        };
    const fallbackTone = resolved.tone ?? entry.line.labelTone;
    const parts =
      resolved.parts && resolved.parts.length > 0
        ? resolved.parts.map((part) => ({
            text: part.text,
            color: resolveLineLabelColor(
              part.tone ?? "line",
              entry.line.color,
              isLight,
            ),
          }))
        : [
            {
              text: resolved.text,
              color: resolveLineLabelColor(
                fallbackTone,
                entry.line.color,
                isLight,
              ),
            },
          ];
    labels.push({
      key: entry.line.key,
      price: entry.price,
      parts,
    });
  }
  primitive.setPlainLabels(labels);
}

const NO_INDICATORS: IndicatorConfig[] = [];
const NO_DRAWINGS: ChartDrawing[] = [];

type ChartHorizontalState = {
  visibleBars: number;
  rightOffset: number;
};

function horizontalFromZoomState(
  state: ChartZoomState | null,
): ChartHorizontalState | null {
  if (
    state &&
    typeof state.visibleBars === "number" &&
    typeof state.rightOffset === "number" &&
    Number.isFinite(state.visibleBars) &&
    Number.isFinite(state.rightOffset) &&
    state.visibleBars >= 1
  ) {
    return { visibleBars: state.visibleBars, rightOffset: state.rightOffset };
  }
  return null;
}

function horizontalStatesClose(
  first: ChartHorizontalState | null | undefined,
  second: ChartHorizontalState | null | undefined,
) {
  if (!first || !second) {
    return first === second;
  }
  return (
    Math.abs(first.visibleBars - second.visibleBars) < 0.001 &&
    Math.abs(first.rightOffset - second.rightOffset) < 0.001
  );
}

function isValidPriceRange(range: unknown): range is ChartZoomRange {
  if (!range || typeof range !== "object") {
    return false;
  }
  const { from, to } = range as ChartZoomRange;
  return Number.isFinite(from) && Number.isFinite(to) && from > 0 && to > from;
}

function priceRangesClose(
  first: ChartZoomRange | null | undefined,
  second: ChartZoomRange | null | undefined,
) {
  if (!first || !second) {
    return first === second;
  }
  return (
    Math.abs(first.from - second.from) < 1e-9 &&
    Math.abs(first.to - second.to) < 1e-9
  );
}

function ensureLatestInPriceRange(
  range: ChartZoomRange,
  latest: number,
  previousClose?: number,
): ChartZoomRange {
  if (!isValidPriceRange(range) || !Number.isFinite(latest)) {
    return range;
  }
  const low =
    typeof previousClose === "number" && Number.isFinite(previousClose)
      ? Math.min(latest, previousClose)
      : latest;
  const high =
    typeof previousClose === "number" && Number.isFinite(previousClose)
      ? Math.max(latest, previousClose)
      : latest;
  const span = range.to - range.from;
  const margin = span * 0.08;
  const tolerance = span * 1e-9;
  const desiredSpan = high - low + margin * 2;

  if (desiredSpan > span * 1.000001) {
    const center = (low + high) / 2;
    return {
      from: center - desiredSpan / 2,
      to: center + desiredSpan / 2,
    };
  }

  let from = range.from;
  let to = range.to;
  if (low - margin < from - tolerance) {
    from = low - margin;
    to = from + span;
  } else if (high + margin > to + tolerance) {
    to = high + margin;
    from = to - span;
  }

  if (
    Math.abs(from - range.from) < 1e-12 &&
    Math.abs(to - range.to) < 1e-12
  ) {
    return range;
  }
  return { from, to };
}

function clampDrawingPrice(value: number, precision: number): number {
  const digits = Math.min(8, Math.max(0, Math.round(precision)));
  const factor = Math.pow(10, digits);
  return Math.max(Math.round(value * factor) / factor, 1 / factor);
}

function drawingHintFor(tool: DrawingTool, hasDraft: boolean): string {
  switch (tool) {
    case "horizontal":
      return "Click the chart to place a horizontal line · Esc to cancel";
    case "note":
      return "Click the chart to place a note · Esc to cancel";
    case "trend":
      return hasDraft
        ? "Click the second point to finish the trend line · Esc to cancel"
        : "Click the first point for the trend line · Esc to cancel";
    case "ray":
      return hasDraft
        ? "Click the second point to finish the ray · Esc to cancel"
        : "Click the first point for the ray · Esc to cancel";
    case "rectangle":
      return hasDraft
        ? "Click the opposite corner to finish the rectangle · Esc to cancel"
        : "Click the first corner for the rectangle · Esc to cancel";
  }
}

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
  if (meta?.kind === "marketEntry") {
    return meta;
  }
  return null;
}

function anchorPriceOf(anchor: AnchorMeta): number {
  return anchor.price;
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
  if (meta.kind === "position" || meta.kind === "positionProtection") {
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
  onLineTap,
  onLineDelete,
  placementHint = null,
  onCancelPlacement,
  locked = false,
  live = true,
  fill = false,
  drawings = NO_DRAWINGS,
  drawingTool = null,
  drawingColor = DEFAULT_DRAWING_COLOR_ID,
  drawingNoteShape = DEFAULT_NOTE_SHAPE,
  drawingScope,
  zoomScope,
  onDrawingsChange,
  onDrawingToolChange,
}: PriceChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const lastCandleRef = useRef<Candle | null>(null);
  const resolvedZoomScope = zoomScope ?? drawingScope ?? "default";
  const zoomKeyRef = useRef(resolvedZoomScope);
  zoomKeyRef.current = resolvedZoomScope;
  const zoomStateRef = useRef<ChartZoomState | null>(null);
  const activeHorizontalRef = useRef<ChartHorizontalState | null>(null);
  const lastChartRef = useRef<IChartApi | null>(null);
  const lastZoomKeyRef = useRef<string | null>(null);
  const lastIntervalRef = useRef<number | null>(null);
  const lastIndexRef = useRef(-1);
  const syncingViewportRef = useRef(false);
  const syncViewportFrameRef = useRef<number | null>(null);
  const pendingHorizontalSaveRef = useRef<{
    key: string;
    horizontal: ChartHorizontalState;
    timer: number;
  } | null>(null);
  const linesRef = useRef(lines);
  linesRef.current = lines;
  const intervalRef = useRef(intervalSec);
  intervalRef.current = intervalSec;
  const instanceId = useId();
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
  const onLineTapRef = useRef(onLineTap);
  const onLineDeleteRef = useRef(onLineDelete);
  const placementHintRef = useRef(placementHint);
  const onCancelPlacementRef = useRef(onCancelPlacement);
  const candlesRef = useRef(candles);
  const livePriceRef = useRef(livePrice);
  const liveRef = useRef(live);
  const drawingPrimitiveRef = useRef<ChartDrawingsPrimitive | null>(null);
  const gridPrimitiveRef = useRef<ChartSquareGridPrimitive | null>(null);
  const isLightRef = useRef(false);
  const drawingsRef = useRef(drawings);
  const drawingToolRef = useRef(drawingTool);
  const drawingColorRef = useRef(drawingColor);
  const drawingNoteShapeRef = useRef(drawingNoteShape);
  const onDrawingsChangeRef = useRef(onDrawingsChange);
  const onDrawingToolChangeRef = useRef(onDrawingToolChange);
  const selectedDrawingIdRef = useRef<string | null>(null);
  const draftRef = useRef<DraftDrawingState | null>(null);
  const previewDrawingRef = useRef<ChartDrawing | null>(null);
  const liveDrawingRef = useRef<ChartDrawing | null>(null);
  const drawingDragRef = useRef<DrawingDragState | null>(null);
  const pendingNoteRef = useRef<PendingNoteState | null>(null);
  const previousDrawingToolRef = useRef(drawingTool);
  const timeAxisRef = useRef<DrawingTimeAxis>({
    firstTime: candles[0]?.time ?? 0,
    intervalSec,
  });
  const [chartVersion, setChartVersion] = useState(0);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(
    null,
  );
  const [drawingMenu, setDrawingMenu] = useState<DrawingMenuState | null>(null);
  const [pendingNote, setPendingNote] = useState<PendingNoteState | null>(null);
  const [noteText, setNoteText] = useState("");
  const [hasDraft, setHasDraft] = useState(false);
  const [fontsReady, setFontsReady] = useState(false);
  const { resolvedTheme } = useTheme();
  const isLight = resolvedTheme === "light";
  isLightRef.current = isLight;
  const candlesReady = candles.length > 0;

  const effectiveCandles = useMemo(
    () => (live ? mergeLiveCandle(candles, livePrice, intervalSec) : candles),
    [candles, live, livePrice, intervalSec],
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
  onLineTapRef.current = onLineTap;
  onLineDeleteRef.current = onLineDelete;
  placementHintRef.current = placementHint;
  onCancelPlacementRef.current = onCancelPlacement;
  candlesRef.current = effectiveCandles;
  livePriceRef.current = livePrice;
  liveRef.current = live;
  timeAxisRef.current = {
    firstTime: candles[0]?.time ?? 0,
    intervalSec,
  };
  drawingsRef.current = drawings;
  drawingToolRef.current = drawingTool;
  drawingColorRef.current = drawingColor;
  drawingNoteShapeRef.current = drawingNoteShape;
  onDrawingsChangeRef.current = onDrawingsChange;
  onDrawingToolChangeRef.current = onDrawingToolChange;

  function persistZoom(key: string, patch: ChartZoomPatch) {
    const next = updateChartZoom(key, instanceId, patch);
    if (zoomKeyRef.current === key) {
      zoomStateRef.current = next;
    }
    return next;
  }

  function flushPendingHorizontalSave() {
    const pending = pendingHorizontalSaveRef.current;
    if (!pending) {
      return;
    }
    window.clearTimeout(pending.timer);
    pendingHorizontalSaveRef.current = null;
    persistZoom(pending.key, {
      visibleBars: pending.horizontal.visibleBars,
      rightOffset: pending.horizontal.rightOffset,
    });
  }

  function queueHorizontalSave(key: string, horizontal: ChartHorizontalState) {
    const pending = pendingHorizontalSaveRef.current;
    if (pending) {
      window.clearTimeout(pending.timer);
    }
    const timer = window.setTimeout(() => {
      const current = pendingHorizontalSaveRef.current;
      if (!current || current.timer !== timer) {
        return;
      }
      pendingHorizontalSaveRef.current = null;
      persistZoom(current.key, {
        visibleBars: current.horizontal.visibleBars,
        rightOffset: current.horizontal.rightOffset,
      });
    }, 140);
    pendingHorizontalSaveRef.current = { key, horizontal, timer };
  }

  function beginViewportSync() {
    syncingViewportRef.current = true;
    if (syncViewportFrameRef.current !== null) {
      window.cancelAnimationFrame(syncViewportFrameRef.current);
      syncViewportFrameRef.current = null;
    }
  }

  function endViewportSyncSoon() {
    if (syncViewportFrameRef.current !== null) {
      window.cancelAnimationFrame(syncViewportFrameRef.current);
    }
    syncViewportFrameRef.current = window.requestAnimationFrame(() => {
      syncViewportFrameRef.current = null;
      syncingViewportRef.current = false;
    });
  }

  function applyHorizontalToChart(
    chart: IChartApi,
    horizontal: ChartHorizontalState,
    lastIndex: number,
  ) {
    if (lastIndex < 0) {
      return;
    }
    const visibleBars = Math.max(1, horizontal.visibleBars);
    const to = lastIndex + horizontal.rightOffset;
    const from = to - visibleBars;
    chart.timeScale().setVisibleLogicalRange({ from, to });
    activeHorizontalRef.current = {
      visibleBars,
      rightOffset: horizontal.rightOffset,
    };
  }

  function latestPriceBounds() {
    const last = lastCandleRef.current;
    const livePriceValue = livePriceRef.current;
    if (
      liveRef.current &&
      Number.isFinite(livePriceValue) &&
      livePriceValue > 0
    ) {
      return {
        latest: livePriceValue,
        previousClose: last ? last.close : livePriceValue,
      };
    }
    if (last) {
      return { latest: last.close, previousClose: last.close };
    }
    return null;
  }

  function syncVerticalToLatest(forceApply = false) {
    const chart = chartRef.current;
    const priceScale = chart?.priceScale("right");
    const stored = zoomStateRef.current?.priceRange;
    if (!chart || !priceScale || !stored) {
      return;
    }
    const bounds = latestPriceBounds();
    if (!bounds) {
      return;
    }
    const next = ensureLatestInPriceRange(
      stored,
      bounds.latest,
      bounds.previousClose,
    );
    if (!forceApply && priceRangesClose(next, stored)) {
      return;
    }
    priceScale.setVisibleRange(next);
    if (!priceRangesClose(next, stored)) {
      persistZoom(zoomKeyRef.current, { priceRange: next });
    }
  }

  function fitPriceScaleToLines(priceScale: IPriceScaleApi) {
    const prices = linesRef.current
      .map((line) => line.price)
      .filter((price) => Number.isFinite(price) && price > 0);
    if (prices.length === 0) {
      // No order levels: hand the price axis back to candle autoscaling.
      priceScale.setAutoScale(true);
      return;
    }
    if (candlesRef.current.length === 0) {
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
  }

  function selectDrawing(id: string | null) {
    selectedDrawingIdRef.current = id;
    setSelectedDrawingId(id);
    drawingPrimitiveRef.current?.setData({ selectedId: id });
  }

  function commitDrawings(next: ChartDrawing[]) {
    const limited =
      next.length > MAX_DRAWINGS_PER_SYMBOL
        ? next.slice(next.length - MAX_DRAWINGS_PER_SYMBOL)
        : next;
    drawingsRef.current = limited;
    drawingPrimitiveRef.current?.setData({ drawings: limited });
    onDrawingsChangeRef.current?.(limited);
  }

  function resetDrawingTool() {
    drawingToolRef.current = null;
    onDrawingToolChangeRef.current?.(null);
  }

  function clearDraftPreview() {
    draftRef.current = null;
    previewDrawingRef.current = null;
    drawingPrimitiveRef.current?.setPreview(null);
    setHasDraft(false);
  }

  function closePendingNote() {
    pendingNoteRef.current = null;
    setPendingNote(null);
    setNoteText("");
  }

  function deleteDrawingById(id: string) {
    const current = drawingsRef.current;
    const next = current.filter((drawing) => drawing.id !== id);
    if (next.length === current.length) {
      return;
    }
    if (selectedDrawingIdRef.current === id) {
      selectDrawing(null);
    }
    setDrawingMenu(null);
    commitDrawings(next);
  }

  function submitPendingNote() {
    const pending = pendingNoteRef.current;
    const text = noteText.trim().slice(0, MAX_NOTE_LENGTH);
    if (!pending || !text) {
      return;
    }
    const drawing: ChartDrawing = {
      id: makeDrawingId(),
      type: "note",
      points: [{ ...pending.point }],
      color: drawingColorRef.current,
      text,
      noteShape: pending.noteShape,
    };
    closePendingNote();
    commitDrawings([...drawingsRef.current, drawing]);
  }

  useEffect(() => {
    if (previousDrawingToolRef.current === drawingTool) {
      return;
    }
    previousDrawingToolRef.current = drawingTool;
    draftRef.current = null;
    previewDrawingRef.current = null;
    drawingPrimitiveRef.current?.setPreview(null);
    setHasDraft(false);
    if (drawingTool) {
      pendingNoteRef.current = null;
      setPendingNote(null);
      setNoteText("");
      if (selectedDrawingIdRef.current) {
        selectDrawing(null);
      }
      setDrawingMenu(null);
    }
  }, [drawingTool]);

  useEffect(() => {
    const primitive = drawingPrimitiveRef.current;
    pendingNoteRef.current = null;
    setPendingNote(null);
    setNoteText("");
    draftRef.current = null;
    previewDrawingRef.current = null;
    liveDrawingRef.current = null;
    drawingDragRef.current = null;
    primitive?.setPreview(null);
    primitive?.setLiveDrawing(null);
    selectedDrawingIdRef.current = null;
    setSelectedDrawingId(null);
    setDrawingMenu(null);
    setHasDraft(false);
    primitive?.setData({ selectedId: null });
  }, [drawingScope]);

  useEffect(() => {
    const selected = selectedDrawingIdRef.current;
    if (selected && !drawings.some((drawing) => drawing.id === selected)) {
      selectedDrawingIdRef.current = null;
      setSelectedDrawingId(null);
      setDrawingMenu(null);
      drawingPrimitiveRef.current?.setData({ selectedId: null });
    }
  }, [drawings]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) {
        return;
      }
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (event.key === "Escape") {
        if (pendingNoteRef.current) {
          event.preventDefault();
          event.stopPropagation();
          closePendingNote();
          return;
        }
        if (draftRef.current) {
          event.preventDefault();
          event.stopPropagation();
          clearDraftPreview();
          resetDrawingTool();
          return;
        }
        if (drawingToolRef.current) {
          event.preventDefault();
          event.stopPropagation();
          resetDrawingTool();
          return;
        }
        if (placementHintRef.current && onCancelPlacementRef.current) {
          event.preventDefault();
          event.stopPropagation();
          onCancelPlacementRef.current();
          return;
        }
        if (selectedDrawingIdRef.current) {
          event.preventDefault();
          event.stopPropagation();
          selectDrawing(null);
          setDrawingMenu(null);
        }
      }
      if (
        (event.key === "Delete" || event.key === "Backspace") &&
        selectedDrawingIdRef.current
      ) {
        event.preventDefault();
        event.stopPropagation();
        deleteDrawingById(selectedDrawingIdRef.current);
      }
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (typeof document === "undefined" || !document.fonts) {
      setFontsReady(true);
      return;
    }
    document.fonts
      .load('700 11px "GeistSans"')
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
    const key = resolvedZoomScope;
    const initial = readChartZoom(key);
    zoomStateRef.current = initial;
    if (lastZoomKeyRef.current !== key) {
      activeHorizontalRef.current = horizontalFromZoomState(initial);
    }

    const unsubscribe = subscribeChartZoom(key, (state, source) => {
      const previous = zoomStateRef.current;
      zoomStateRef.current = state;
      if (source === instanceId) {
        return;
      }
      const chart = chartRef.current;
      if (!chart || lastZoomKeyRef.current !== key) {
        return;
      }
      const horizontal = horizontalFromZoomState(state);
      const lastIndex = lastIndexRef.current;
      if (horizontal && lastIndex >= 0) {
        const current = activeHorizontalRef.current;
        if (!current || !horizontalStatesClose(current, horizontal)) {
          beginViewportSync();
          applyHorizontalToChart(chart, horizontal, lastIndex);
          endViewportSyncSoon();
        }
      }
      const priceScale = chart.priceScale("right");
      const storedPriceRange = state?.priceRange;
      if (storedPriceRange) {
        const currentRange = priceScale.getVisibleRange();
        if (!currentRange || !priceRangesClose(currentRange, storedPriceRange)) {
          priceScale.setVisibleRange(storedPriceRange);
        }
      } else if (previous?.priceRange) {
        priceScale.setAutoScale(true);
      }
    });

    return () => {
      flushPendingHorizontalSave();
      unsubscribe();
    };
  }, [resolvedZoomScope]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !fontsReady) {
      return;
    }

    const dark = !isLight;
    const chrome = dark
      ? {
          text: "#C8D2E4",
          grid: "rgba(122, 144, 184, 0.42)",
          border: "#263350",
          crosshair: "rgba(200, 210, 228, 0.5)",
          labelBackground: "#263350",
          priceLine: "rgba(200, 210, 228, 0.55)",
        }
      : {
          text: "#454545",
          grid: "rgba(15, 23, 42, 0.16)",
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
          "'GeistSans', 'GeistSans Fallback', ui-sans-serif, system-ui, sans-serif",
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
          visible: false,
        },
        horzLines: {
          visible: false,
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
    const drawingPrimitive = new ChartDrawingsPrimitive();
    series.attachPrimitive(drawingPrimitive);
    drawingPrimitiveRef.current = drawingPrimitive;
    const gridPrimitive = new ChartSquareGridPrimitive(chrome.grid);
    series.attachPrimitive(gridPrimitive);
    gridPrimitiveRef.current = gridPrimitive;
    setChartVersion((version) => version + 1);

    function mainPaneBounds() {
      const height = chart.panes()[0]?.getHeight() ?? container!.clientHeight;
      const width = chart.timeScale().width() || container!.clientWidth;
      return { width, height };
    }

    function isWithinMainPane(x: number, y: number) {
      const bounds = mainPaneBounds();
      return x >= 0 && y >= 0 && x <= bounds.width && y <= bounds.height;
    }

    function pointAtPixel(x: number, y: number): DrawingPoint | null {
      const currentSeries = seriesRef.current;
      if (!currentSeries) {
        return null;
      }
      const rawPrice = currentSeries.coordinateToPrice(y);
      const time = chartXToTime(chart, x, timeAxisRef.current);
      if (rawPrice === null || time === null) {
        return null;
      }
      return {
        time,
        price: clampDrawingPrice(rawPrice, precisionRef.current),
      };
    }

    function capturePointer(pointerId: number) {
      try {
        container!.setPointerCapture(pointerId);
      } catch {
        // Synthetic or already-released pointers cannot be captured.
      }
    }

    function releasePointer(pointerId: number) {
      try {
        if (container!.hasPointerCapture(pointerId)) {
          container!.releasePointerCapture(pointerId);
        }
      } catch {
        // The pointer may already be gone.
      }
    }

    function updateDraftPreview(draft: DraftDrawingState) {
      const preview: ChartDrawing = {
        id: "preview",
        type: draft.type,
        points: [{ ...draft.start }, { ...draft.current }],
        color: drawingColorRef.current,
      };
      previewDrawingRef.current = preview;
      drawingPrimitiveRef.current?.setPreview(preview);
    }

    function finishDraft() {
      const draft = draftRef.current;
      if (!draft) {
        return;
      }
      const drawing: ChartDrawing = {
        id: makeDrawingId(),
        type: draft.type,
        points: [{ ...draft.start }, { ...draft.current }],
        color: drawingColorRef.current,
      };
      draftRef.current = null;
      previewDrawingRef.current = null;
      drawingPrimitiveRef.current?.setPreview(null);
      setHasDraft(false);
      commitDrawings([...drawingsRef.current, drawing]);
      resetDrawingTool();
    }

    function openPendingNote(
      point: DrawingPoint,
      localX: number,
      localY: number,
    ) {
      const width = 232;
      const left = Math.min(
        Math.max(localX + 10, 8),
        Math.max(container!.clientWidth - width - 8, 8),
      );
      const top = Math.min(
        Math.max(localY - 16, 8),
        Math.max(container!.clientHeight - 136, 8),
      );
      const pending: PendingNoteState = {
        point: { ...point },
        left,
        top,
        noteShape: drawingNoteShapeRef.current,
      };
      pendingNoteRef.current = pending;
      setPendingNote(pending);
      setNoteText("");
      resetDrawingTool();
    }

    function beginToolPlacement(
      event: PointerEvent,
      localX: number,
      localY: number,
      point: DrawingPoint,
    ) {
      const tool = drawingToolRef.current;
      if (!tool) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      setMenu(null);
      setDrawingMenu(null);
      if (selectedDrawingIdRef.current) {
        selectDrawing(null);
      }

      if (tool === "horizontal") {
        const drawing: ChartDrawing = {
          id: makeDrawingId(),
          type: "horizontal",
          points: [{ ...point }],
          color: drawingColorRef.current,
        };
        commitDrawings([...drawingsRef.current, drawing]);
        resetDrawingTool();
        return;
      }
      if (tool === "note") {
        openPendingNote(point, localX, localY);
        return;
      }

      const existing = draftRef.current;
      if (existing) {
        existing.stage = "second";
        existing.pointerDown = true;
        existing.moved = false;
        existing.downX = localX;
        existing.downY = localY;
        existing.current = { ...point };
        existing.currentX = localX;
        existing.currentY = localY;
        updateDraftPreview(existing);
        capturePointer(event.pointerId);
        return;
      }

      const draft: DraftDrawingState = {
        type: tool,
        start: { ...point },
        current: { ...point },
        startX: localX,
        startY: localY,
        currentX: localX,
        currentY: localY,
        downX: localX,
        downY: localY,
        pointerDown: true,
        moved: false,
        stage: "first",
      };
      draftRef.current = draft;
      setHasDraft(true);
      updateDraftPreview(draft);
      capturePointer(event.pointerId);
    }

    function findInteractiveAt(y: number) {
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
        if (
          (!entry.line.draggable && !entry.line.tappable) ||
          !entry.line.meta
        ) {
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

    function clearHoldTimer(drag: DragState | null) {
      if (drag?.holdTimer != null) {
        window.clearTimeout(drag.holdTimer);
        drag.holdTimer = null;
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
          lineStyle: LineStyle.Dotted,
          axisLabelVisible: true,
          title,
        });
        return;
      }
      previewLineRef.current.applyOptions({ price, color, title });
    }

    function handleTouchStart(event: TouchEvent) {
      if (event.touches.length !== 1) {
        return;
      }
      if (
        event.target instanceof Element &&
        (event.target.closest("[data-line-action]") ||
          event.target.closest("[data-drawing-action]"))
      ) {
        return;
      }
      const touch = event.touches[0];
      const rect = container!.getBoundingClientRect();
      const localX = touch.clientX - rect.left;
      const localY = touch.clientY - rect.top;
      let shouldCapture = false;
      if (pendingNoteRef.current) {
        shouldCapture = true;
      } else if (drawingToolRef.current) {
        shouldCapture = isWithinMainPane(localX, localY);
      } else if (isWithinMainPane(localX, localY)) {
        const currentSeries = seriesRef.current;
        if (findInteractiveAt(localY)) {
          shouldCapture = true;
        } else if (currentSeries && drawingsRef.current.length > 0) {
          shouldCapture = Boolean(
            hitTestChartDrawing({
              chart,
              series: currentSeries,
              drawings: drawingsRef.current,
              axis: timeAxisRef.current,
              bounds: mainPaneBounds(),
              x: localX,
              y: localY,
              selectedId: selectedDrawingIdRef.current,
            }),
          );
        }
      }
      if (shouldCapture) {
        event.preventDefault();
        event.stopPropagation();
      }
    }

    function handlePointerDown(event: PointerEvent) {
      const currentSeries = seriesRef.current;
      if (!currentSeries) {
        return;
      }
      if (
        event.target instanceof Element &&
        (event.target.closest("[data-line-action]") ||
          event.target.closest("[data-drawing-action]"))
      ) {
        return;
      }
      setMenu(null);
      setDrawingMenu(null);
      const rect = container!.getBoundingClientRect();
      const localX = event.clientX - rect.left;
      const localY = event.clientY - rect.top;

      if (pendingNoteRef.current) {
        event.preventDefault();
        event.stopPropagation();
        closePendingNote();
        return;
      }

      if (drawingToolRef.current) {
        if (!isWithinMainPane(localX, localY)) {
          return;
        }
        const point = pointAtPixel(localX, localY);
        if (!point) {
          return;
        }
        beginToolPlacement(event, localX, localY, point);
        return;
      }

      const entry = findInteractiveAt(localY);
      if (entry) {
        event.preventDefault();
        event.stopPropagation();
        setDrawingMenu(null);
        if (selectedDrawingIdRef.current) {
          selectDrawing(null);
        }
        const drag: DragState = {
          key: entry.line.key,
          price: entry.price,
          originalPrice: entry.price,
          draggable: Boolean(entry.line.draggable),
          holdTimer: null,
          longPressed: false,
          anchor: anchorMetaOf(entry.line.meta),
          field: null,
          startX: event.clientX,
          startY: event.clientY,
          downX: localX,
          downY: localY,
          moved: false,
        };
        if (!drag.draggable && entry.line.holdToDrag) {
          drag.holdTimer = window.setTimeout(() => {
            const active = draggingRef.current;
            if (!active || active !== drag || active.moved) {
              return;
            }
            active.draggable = true;
            active.longPressed = true;
            active.holdTimer = null;
            container!.style.cursor = "grabbing";
          }, HOLD_DRAG_MS);
        }
        draggingRef.current = drag;
        capturePointer(event.pointerId);
        container!.style.cursor = drag.draggable ? "grabbing" : "pointer";
        return;
      }

      const currentDrawings = drawingsRef.current;
      if (currentDrawings.length > 0 && isWithinMainPane(localX, localY)) {
        const hit = hitTestChartDrawing({
          chart,
          series: currentSeries,
          drawings: currentDrawings,
          axis: timeAxisRef.current,
          bounds: mainPaneBounds(),
          x: localX,
          y: localY,
          selectedId: selectedDrawingIdRef.current,
        });
        if (hit) {
          event.preventDefault();
          event.stopPropagation();
          if (selectedDrawingIdRef.current !== hit.drawing.id) {
            selectDrawing(hit.drawing.id);
          }
          const rawPrice = currentSeries.coordinateToPrice(localY);
          const pointerTime = chartXToTime(chart, localX, timeAxisRef.current);
          if (rawPrice === null || pointerTime === null) {
            return;
          }
          drawingDragRef.current = {
            kind: hit.handleIndex !== null ? "handle" : "move",
            drawingId: hit.drawing.id,
            handleIndex: hit.handleIndex,
            original: hit.drawing,
            current: hit.drawing,
            startPrice: rawPrice,
            startTime: pointerTime,
            downX: localX,
            downY: localY,
            startClientX: event.clientX,
            startClientY: event.clientY,
            moved: false,
          };
          capturePointer(event.pointerId);
          container!.style.cursor = "grabbing";
          return;
        }
      }

      setDrawingMenu(null);
      if (selectedDrawingIdRef.current) {
        selectDrawing(null);
      }
    }

    function handlePointerMove(event: PointerEvent) {
      const currentSeries = seriesRef.current;
      if (!currentSeries) {
        return;
      }
      const rect = container!.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;

      const draft = draftRef.current;
      if (draft) {
        const bounds = mainPaneBounds();
        if (
          draft.pointerDown &&
          !draft.moved &&
          (Math.abs(x - draft.downX) >= CLICK_SLOP_PX ||
            Math.abs(y - draft.downY) >= CLICK_SLOP_PX)
        ) {
          draft.moved = true;
        }
        const clampedX = Math.min(Math.max(x, 0), bounds.width);
        const clampedY = Math.min(Math.max(y, 0), bounds.height);
        const point = pointAtPixel(clampedX, clampedY);
        if (point) {
          draft.current = point;
          draft.currentX = clampedX;
          draft.currentY = clampedY;
          updateDraftPreview(draft);
        }
        if (drawingToolRef.current) {
          event.preventDefault();
          event.stopPropagation();
          container!.style.cursor = "crosshair";
          return;
        }
      }

      const drawingDrag = drawingDragRef.current;
      if (drawingDrag) {
        event.preventDefault();
        event.stopPropagation();
        if (!drawingDrag.moved) {
          if (
            Math.abs(event.clientX - drawingDrag.startClientX) <
              CLICK_SLOP_PX &&
            Math.abs(event.clientY - drawingDrag.startClientY) < CLICK_SLOP_PX
          ) {
            return;
          }
          drawingDrag.moved = true;
        }
        const rawPrice = currentSeries.coordinateToPrice(y);
        const time = chartXToTime(chart, x, timeAxisRef.current);
        if (rawPrice === null || time === null) {
          return;
        }
        const digits = precisionRef.current;
        let next: ChartDrawing;
        if (drawingDrag.kind === "handle" && drawingDrag.handleIndex !== null) {
          const points = drawingDrag.original.points.map((point) => ({
            ...point,
          }));
          const pointIndex = drawingDrag.handleIndex;
          if (points[pointIndex]) {
            if (drawingDrag.original.type === "horizontal") {
              points[0] = {
                ...points[0],
                price: clampDrawingPrice(rawPrice, digits),
              };
            } else {
              points[pointIndex] = {
                time,
                price: clampDrawingPrice(rawPrice, digits),
              };
            }
          }
          next = { ...drawingDrag.original, points };
        } else if (drawingDrag.original.type === "horizontal") {
          const first = drawingDrag.original.points[0];
          next = {
            ...drawingDrag.original,
            points: [
              {
                ...first,
                price: clampDrawingPrice(rawPrice, digits),
              },
            ],
          };
        } else {
          const priceDelta = rawPrice - drawingDrag.startPrice;
          const timeDelta = time - drawingDrag.startTime;
          next = {
            ...drawingDrag.original,
            points: drawingDrag.original.points.map((point) => ({
              time: point.time + timeDelta,
              price: clampDrawingPrice(point.price + priceDelta, digits),
            })),
          };
        }
        drawingDrag.current = next;
        liveDrawingRef.current = next;
        drawingPrimitiveRef.current?.setLiveDrawing(next);
        return;
      }

      const drag = draggingRef.current;
      if (!drag) {
        if (drawingToolRef.current) {
          container!.style.cursor = "crosshair";
          return;
        }
        const interactive = findInteractiveAt(y);
        if (interactive) {
          container!.style.cursor = interactive.line.draggable
            ? "ns-resize"
            : "pointer";
          return;
        }
        const hit =
          drawingsRef.current.length > 0 && isWithinMainPane(x, y)
            ? hitTestChartDrawing({
                chart,
                series: currentSeries,
                drawings: drawingsRef.current,
                axis: timeAxisRef.current,
                bounds: mainPaneBounds(),
                x,
                y,
                selectedId: selectedDrawingIdRef.current,
              })
            : null;
        if (hit) {
          container!.style.cursor =
            hit.handleIndex !== null || hit.drawing.type !== "horizontal"
              ? "grab"
              : "ns-resize";
        } else {
          container!.style.cursor = "";
        }
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const movedEnough =
        drag.moved ||
        Math.abs(event.clientX - drag.startX) >= CLICK_SLOP_PX ||
        Math.abs(event.clientY - drag.startY) >= CLICK_SLOP_PX;
      if (!movedEnough) {
        return;
      }
      if (!drag.moved) {
        drag.moved = true;
        if (!drag.draggable) {
          clearHoldTimer(drag);
          return;
        }
      }
      if (!drag.draggable) {
        return;
      }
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
        entry.api.applyOptions({
          price: next,
          ...(!entry.line.plainLabel && entry.line.titleForPrice
            ? { title: entry.line.titleForPrice(next) }
            : {}),
        });
        syncPlainLabels(
          drawingPrimitiveRef.current,
          overlaysRef.current,
          isLightRef.current,
        );
      }
    }

    function finishDrag(event: PointerEvent) {
      if (event.type === "pointercancel") {
        const draft = draftRef.current;
        if (draft?.pointerDown) {
          draft.pointerDown = false;
          releasePointer(event.pointerId);
          draftRef.current = null;
          previewDrawingRef.current = null;
          drawingPrimitiveRef.current?.setPreview(null);
          setHasDraft(false);
          resetDrawingTool();
        }
        if (drawingDragRef.current) {
          drawingDragRef.current = null;
          releasePointer(event.pointerId);
          liveDrawingRef.current = null;
          drawingPrimitiveRef.current?.setLiveDrawing(null);
          container!.style.cursor = "";
        }
        const drag = draggingRef.current;
        if (drag) {
          draggingRef.current = null;
          clearHoldTimer(drag);
          clearPreview();
          releasePointer(event.pointerId);
          container!.style.cursor = "";
          const entry = overlaysRef.current.get(drag.key);
          if (entry) {
            entry.price = drag.originalPrice;
            entry.api.applyOptions({
              price: drag.originalPrice,
              title: entry.line.plainLabel ? "" : entry.line.title,
            });
          }
          syncPlainLabels(
            drawingPrimitiveRef.current,
            overlaysRef.current,
            isLightRef.current,
          );
        }
        return;
      }

      const draft = draftRef.current;
      if (draft && draft.pointerDown) {
        event.preventDefault();
        event.stopPropagation();
        draft.pointerDown = false;
        releasePointer(event.pointerId);
        if (draft.stage === "first") {
          if (draft.moved) {
            if (
              Math.hypot(
                draft.currentX - draft.startX,
                draft.currentY - draft.startY,
              ) >= CLICK_SLOP_PX
            ) {
              finishDraft();
            } else {
              draft.moved = false;
            }
          }
          return;
        }
        if (draft.stage === "second") {
          if (
            Math.hypot(
              draft.currentX - draft.startX,
              draft.currentY - draft.startY,
            ) >= 3
          ) {
            finishDraft();
          } else {
            draft.stage = "first";
            draft.moved = false;
            updateDraftPreview(draft);
          }
        }
        return;
      }

      const drawingDrag = drawingDragRef.current;
      if (drawingDrag) {
        event.preventDefault();
        event.stopPropagation();
        drawingDragRef.current = null;
        releasePointer(event.pointerId);
        container!.style.cursor = "";
        drawingPrimitiveRef.current?.setLiveDrawing(null);
        liveDrawingRef.current = null;
        if (drawingDrag.moved) {
          const current = drawingDrag.current;
          commitDrawings(
            drawingsRef.current.map((drawing) =>
              drawing.id === current.id ? current : drawing,
            ),
          );
          setDrawingMenu(null);
        } else {
          const width = container!.clientWidth;
          const height = container!.clientHeight;
          setDrawingMenu({
            id: drawingDrag.drawingId,
            x: Math.min(
              Math.max(drawingDrag.downX, 14),
              Math.max(width - 14, 24),
            ),
            y: Math.min(
              Math.max(drawingDrag.downY, 14),
              Math.max(height - 14, 24),
            ),
          });
        }
        return;
      }

      const drag = draggingRef.current;
      if (!drag) {
        return;
      }
      draggingRef.current = null;
      clearHoldTimer(drag);
      container!.style.cursor = "";
      clearPreview();
      releasePointer(event.pointerId);

      const entry = overlaysRef.current.get(drag.key);

      if (drag.anchor) {
        if (
          drag.moved &&
          drag.field &&
          Math.abs(drag.price - anchorPriceOf(drag.anchor)) > 1e-9
        ) {
          const derived: ChartLineMeta = {
            kind: "marketProtection",
            field: drag.field,
          };
          onLineChangeRef.current?.(derived, drag.price);
        }
        return;
      }

      if (!drag.moved) {
        if (drag.longPressed) {
          return;
        }
        if (entry?.line.tappable && entry.line.meta) {
          onLineTapRef.current?.(entry.line.meta);
        } else if (entry?.line.removable && entry.line.meta) {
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
          entry.api.applyOptions({
            price: drag.originalPrice,
            title: entry.line.plainLabel ? "" : entry.line.title,
          });
          syncPlainLabels(
            drawingPrimitiveRef.current,
            overlaysRef.current,
            isLightRef.current,
          );
        }
      }
    }

    function handleContextMenu(event: MouseEvent) {
      const drag = draggingRef.current;
      if (!drag) {
        return;
      }
      const entry = overlaysRef.current.get(drag.key);
      if (drag.longPressed || entry?.line.holdToDrag) {
        event.preventDefault();
      }
    }

    type PriceGesture = {
      key: string;
      startAutoScale: boolean;
      startRange: ChartZoomRange | null;
    };
    let priceGesture: PriceGesture | null = null;
    let priceCaptureFrame: number | null = null;

    function handleLogicalRangeChange(range: LogicalRange | null) {
      if (!range || syncingViewportRef.current) {
        return;
      }
      const lastIndex = lastIndexRef.current;
      if (lastIndex < 0) {
        return;
      }
      const visibleBars = range.to - range.from;
      if (!Number.isFinite(visibleBars) || visibleBars < 1) {
        return;
      }
      const horizontal: ChartHorizontalState = {
        visibleBars,
        rightOffset: range.to - lastIndex,
      };
      const current = activeHorizontalRef.current;
      if (current && horizontalStatesClose(current, horizontal)) {
        return;
      }
      activeHorizontalRef.current = horizontal;
      queueHorizontalSave(zoomKeyRef.current, horizontal);
    }

    function isOnPriceAxis(clientX: number, clientY: number) {
      const rect = container!.getBoundingClientRect();
      const localX = clientX - rect.left;
      const localY = clientY - rect.top;
      const bounds = mainPaneBounds();
      return (
        localX >= bounds.width &&
        localX <= rect.width &&
        localY >= 0 &&
        localY <= bounds.height
      );
    }

    function canScaleFromAxis() {
      if (drawingToolRef.current || pendingNoteRef.current) {
        return false;
      }
      return chart.options().handleScale !== false;
    }

    function schedulePriceCapture(
      gesture: PriceGesture | null,
      resetKey: string | null = null,
    ) {
      if (priceCaptureFrame !== null) {
        window.cancelAnimationFrame(priceCaptureFrame);
      }
      priceCaptureFrame = window.requestAnimationFrame(() => {
        priceCaptureFrame = null;
        if (chartRef.current !== chart) {
          return;
        }
        const priceScale = chart.priceScale("right");
        if (resetKey) {
          if (zoomKeyRef.current !== resetKey) {
            return;
          }
          priceScale.setAutoScale(true);
          persistZoom(resetKey, { priceRange: null });
          return;
        }
        if (!gesture || zoomKeyRef.current !== gesture.key) {
          return;
        }
        const range = priceScale.getVisibleRange();
        if (priceScale.options().autoScale) {
          if (
            gesture.startAutoScale &&
            (gesture.startRange
              ? priceRangesClose(gesture.startRange, range)
              : !range)
          ) {
            return;
          }
          persistZoom(gesture.key, { priceRange: null });
          return;
        }
        if (!isValidPriceRange(range)) {
          return;
        }
        if (
          !gesture.startAutoScale &&
          gesture.startRange &&
          priceRangesClose(gesture.startRange, range)
        ) {
          return;
        }
        persistZoom(gesture.key, { priceRange: range });
      });
    }

    function handlePriceAxisPointerDown(event: PointerEvent) {
      if (!canScaleFromAxis() || !isOnPriceAxis(event.clientX, event.clientY)) {
        return;
      }
      const priceScale = chart.priceScale("right");
      const range = priceScale.getVisibleRange();
      priceGesture = {
        key: zoomKeyRef.current,
        startAutoScale: Boolean(priceScale.options().autoScale),
        startRange: isValidPriceRange(range)
          ? { from: range.from, to: range.to }
          : null,
      };
    }

    function handlePriceAxisPointerEnd() {
      const gesture = priceGesture;
      if (!gesture) {
        return;
      }
      priceGesture = null;
      schedulePriceCapture(gesture);
    }

    function handlePriceAxisDoubleClick(event: MouseEvent) {
      if (!canScaleFromAxis() || !isOnPriceAxis(event.clientX, event.clientY)) {
        return;
      }
      priceGesture = null;
      schedulePriceCapture(null, zoomKeyRef.current);
    }

    const timeScale = chart.timeScale();
    timeScale.subscribeVisibleLogicalRangeChange(handleLogicalRangeChange);

    container.addEventListener("pointerdown", handlePointerDown, true);
    container.addEventListener("pointermove", handlePointerMove, true);
    container.addEventListener("pointerup", finishDrag, true);
    container.addEventListener("pointercancel", finishDrag, true);
    container.addEventListener("pointerdown", handlePriceAxisPointerDown, true);
    container.addEventListener("pointerup", handlePriceAxisPointerEnd, true);
    container.addEventListener("pointercancel", handlePriceAxisPointerEnd, true);
    container.addEventListener("dblclick", handlePriceAxisDoubleClick, true);
    container.addEventListener("touchstart", handleTouchStart, {
      capture: true,
      passive: false,
    });
    container.addEventListener("contextmenu", handleContextMenu, true);

    return () => {
      const activeDrag = draggingRef.current;
      if (activeDrag?.holdTimer != null) {
        window.clearTimeout(activeDrag.holdTimer);
      }
      if (priceCaptureFrame !== null) {
        window.cancelAnimationFrame(priceCaptureFrame);
        priceCaptureFrame = null;
      }
      timeScale.unsubscribeVisibleLogicalRangeChange(handleLogicalRangeChange);
      container.removeEventListener("pointerdown", handlePointerDown, true);
      container.removeEventListener("pointermove", handlePointerMove, true);
      container.removeEventListener("pointerup", finishDrag, true);
      container.removeEventListener("pointercancel", finishDrag, true);
      container.removeEventListener(
        "pointerdown",
        handlePriceAxisPointerDown,
        true,
      );
      container.removeEventListener(
        "pointerup",
        handlePriceAxisPointerEnd,
        true,
      );
      container.removeEventListener(
        "pointercancel",
        handlePriceAxisPointerEnd,
        true,
      );
      container.removeEventListener("dblclick", handlePriceAxisDoubleClick, true);
      container.removeEventListener("touchstart", handleTouchStart, true);
      container.removeEventListener("contextmenu", handleContextMenu, true);
      flushPendingHorizontalSave();
      if (syncViewportFrameRef.current !== null) {
        window.cancelAnimationFrame(syncViewportFrameRef.current);
        syncViewportFrameRef.current = null;
      }
      syncingViewportRef.current = false;
      activeHorizontalRef.current = null;
      lastChartRef.current = null;
      lastZoomKeyRef.current = null;
      lastIntervalRef.current = null;
      lastIndexRef.current = -1;
      draggingRef.current = null;
      drawingDragRef.current = null;
      previewLineRef.current = null;
      overlaysRef.current.clear();
      indicatorSeriesRef.current.clear();
      bidLineRef.current = null;
      askLineRef.current = null;
      drawingPrimitiveRef.current = null;
      gridPrimitiveRef.current = null;
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
      lastCandleRef.current = null;
    };
  }, [precision, isLight, palette, fontsReady]);

  const bidPrice = bid ?? livePrice;
  const askPrice = ask ?? livePrice;
  const firstCandleTime = candles[0]?.time ?? 0;

  useEffect(() => {
    const primitive = drawingPrimitiveRef.current;
    if (!primitive) {
      return;
    }
    primitive.setData({
      drawings,
      selectedId: selectedDrawingIdRef.current,
      axis: timeAxisRef.current,
      isLight,
    });
    primitive.setPreview(previewDrawingRef.current);
    primitive.setLiveDrawing(liveDrawingRef.current);
  }, [drawings, chartVersion, isLight, intervalSec, firstCandleTime]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) {
      return;
    }
    const interactionLocked =
      locked || Boolean(drawingTool) || Boolean(pendingNote);
    chart.applyOptions({
      handleScroll: !interactionLocked,
      handleScale: !interactionLocked,
    });
  }, [locked, drawingTool, pendingNote, chartVersion]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }
    container.style.touchAction =
      drawingTool || pendingNote ? "none" : "";
    if (drawingTool) {
      container.style.cursor = "crosshair";
    } else if (!draggingRef.current && !drawingDragRef.current) {
      container.style.cursor = "";
    }
  }, [drawingTool, pendingNote, chartVersion]);

  useEffect(() => {
    const series = seriesRef.current;
    if (!series) {
      return;
    }
    if (
      !live ||
      !Number.isFinite(bidPrice) ||
      !Number.isFinite(askPrice) ||
      bidPrice <= 0 ||
      askPrice <= 0
    ) {
      if (bidLineRef.current) {
        series.removePriceLine(bidLineRef.current);
        bidLineRef.current = null;
      }
      if (askLineRef.current) {
        series.removePriceLine(askLineRef.current);
        askLineRef.current = null;
      }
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
  }, [bidPrice, askPrice, chartVersion, live]);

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
      const plain = Boolean(line.plainLabel);
      const api = series.createPriceLine({
        price: line.price,
        color: line.color,
        lineWidth: line.width ?? 1,
        lineStyle: line.dotted ? LineStyle.Dotted : LineStyle.Solid,
        axisLabelVisible: !plain,
        title: plain ? "" : line.title,
      });
      overlaysRef.current.set(line.key, { line, api, price: line.price });
    }
    syncPlainLabels(drawingPrimitiveRef.current, overlaysRef.current, isLight);
  }, [lines, isLight, chartVersion]);

  useEffect(() => {
    syncPlainLabels(drawingPrimitiveRef.current, overlaysRef.current, isLight);
  });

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
    const chart = chartRef.current;
    const series = seriesRef.current;
    if (!chart || !series || candles.length === 0) {
      return;
    }

    const nextCandles = liveRef.current
      ? mergeLiveCandle(candles, livePriceRef.current, intervalSec)
      : candles;
    const data: CandlestickData<UTCTimestamp>[] = nextCandles.map((candle) => ({
      time: candle.time as UTCTimestamp,
      open: candle.open,
      high: candle.high,
      low: candle.low,
      close: candle.close,
    }));
    const nextLastIndex = nextCandles.length - 1;
    const currentZoomKey = resolvedZoomScope;
    const chartChanged = lastChartRef.current !== chart;
    const scopeChanged = lastZoomKeyRef.current !== currentZoomKey;
    const intervalChanged = lastIntervalRef.current !== intervalSec;
    const resetView = chartChanged || scopeChanged || intervalChanged;
    const savedZoom = readChartZoom(currentZoomKey);
    let horizontal: ChartHorizontalState | null = null;

    if (resetView) {
      horizontal = horizontalFromZoomState(savedZoom);
    } else {
      const liveRange = chart.timeScale().getVisibleLogicalRange();
      const previousLastIndex = lastIndexRef.current;
      if (liveRange && previousLastIndex >= 0) {
        const visibleBars = liveRange.to - liveRange.from;
        if (Number.isFinite(visibleBars) && visibleBars >= 1) {
          horizontal = {
            visibleBars,
            rightOffset: liveRange.to - previousLastIndex,
          };
        }
      }
      horizontal =
        horizontal ??
        activeHorizontalRef.current ??
        horizontalFromZoomState(savedZoom);
    }

    beginViewportSync();
    series.setData(data);
    lastCandleRef.current = nextCandles[nextLastIndex];
    lastIndexRef.current = nextLastIndex;
    lastChartRef.current = chart;
    lastZoomKeyRef.current = currentZoomKey;
    lastIntervalRef.current = intervalSec;

    if (horizontal) {
      applyHorizontalToChart(chart, horizontal, nextLastIndex);
    } else if (resetView) {
      chart.timeScale().fitContent();
    }

    if (savedZoom?.priceRange) {
      zoomStateRef.current = savedZoom;
      syncVerticalToLatest(true);
    }
    endViewportSyncSoon();
  }, [candles, isLight, intervalSec, chartVersion, resolvedZoomScope, live]);

  useEffect(() => {
    const chart = chartRef.current;
    const priceScale = chart?.priceScale("right");
    if (!chart || !priceScale) {
      return;
    }

    if (zoomStateRef.current?.priceRange) {
      syncVerticalToLatest(true);
      return;
    }

    fitPriceScaleToLines(priceScale);
  }, [
    lines,
    chartVersion,
    candlesReady,
    intervalSec,
    resolvedZoomScope,
  ]);

  useEffect(() => {
    const series = seriesRef.current;
    const last = lastCandleRef.current;
    if (!series || !last || !live) {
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
      syncVerticalToLatest();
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
    syncVerticalToLatest();
  }, [livePrice, intervalSec, live]);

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
      {placementHint ? (
        <div
          data-line-action
          className="absolute bottom-8 left-1/2 z-20 flex w-max max-w-[calc(100%-16px)] -translate-x-1/2 select-none items-center gap-2 rounded-full border border-primary/40 bg-background/90 px-3 py-1 text-center text-[10px] font-bold leading-4 text-foreground shadow-[0_4px_18px_rgba(0,0,0,0.35)] backdrop-blur-sm"
        >
          <span>{placementHint}</span>
          {onCancelPlacement ? (
            <button
              type="button"
              onClick={onCancelPlacement}
              className="shrink-0 rounded-full border border-line bg-panel-soft px-2 py-0.5 text-[9px] font-bold text-muted-foreground transition-colors hover:text-foreground"
            >
              Cancel
            </button>
          ) : null}
        </div>
      ) : drawingTool ? (
        <div className="pointer-events-none absolute bottom-8 left-1/2 z-20 w-max max-w-[calc(100%-16px)] -translate-x-1/2 select-none rounded-full border border-primary/40 bg-background/90 px-3 py-1 text-center text-[10px] font-bold leading-4 text-foreground shadow-[0_4px_18px_rgba(0,0,0,0.35)] backdrop-blur-sm">
          {drawingHintFor(drawingTool, hasDraft)}
        </div>
      ) : null}
      {pendingNote ? (
        <form
          data-drawing-action
          onSubmit={(event) => {
            event.preventDefault();
            submitPendingNote();
          }}
          onPointerDown={(event) => event.stopPropagation()}
          className="absolute z-30 w-[232px] rounded-xl border border-line bg-background p-2.5 shadow-[0_12px_36px_rgba(0,0,0,0.45)]"
          style={{ left: pendingNote.left, top: pendingNote.top }}
        >
          <span className="mb-1.5 block text-[9px] font-bold uppercase tracking-[0.12em] text-muted-foreground">
            Chart note
          </span>
          <input
            aria-label="Chart note"
            autoFocus
            value={noteText}
            maxLength={MAX_NOTE_LENGTH}
            onChange={(event) => setNoteText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                closePendingNote();
              }
            }}
            placeholder="e.g. Resistance retest"
            className="h-8 w-full rounded-lg border border-line bg-panel-soft px-2 text-[11px] font-bold text-foreground outline-none placeholder:text-muted-foreground focus:border-primary/60"
          />
          <div className="mt-2 flex items-center justify-between gap-2">
            <span className="font-mono text-[9px] font-bold tabular-nums text-muted-foreground">
              {noteText.length}/{MAX_NOTE_LENGTH}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={closePendingNote}
                className="h-7 rounded-lg border border-line bg-panel-soft px-2 text-[10px] font-bold text-muted-foreground transition-colors hover:text-foreground"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!noteText.trim()}
                className="h-7 rounded-lg bg-primary px-2.5 text-[10px] font-bold text-primary-foreground transition-opacity disabled:opacity-40"
              >
                Add note
              </button>
            </div>
          </div>
        </form>
      ) : null}
      {drawingMenu &&
      drawings.some((drawing) => drawing.id === drawingMenu.id) ? (
        <div
          data-drawing-action
          className="absolute z-30 -translate-y-1/2"
          style={{ left: drawingMenu.x, top: drawingMenu.y }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            aria-label="Delete drawing"
            title="Delete drawing"
            onClick={() => deleteDrawingById(drawingMenu.id)}
            className="grid h-6 w-6 place-items-center rounded-full bg-loss text-background shadow-[0_2px_10px_rgba(0,0,0,0.45)] transition-transform hover:scale-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="h-3.5 w-3.5" strokeWidth={3} aria-hidden="true" />
          </button>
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
