import type {
  IChartApi,
  IPanePrimitivePaneView,
  IPrimitivePaneRenderer,
  ISeriesApi,
  ISeriesPrimitive,
  Logical,
  SeriesAttachedParameter,
  Time,
  UTCTimestamp,
} from "lightweight-charts";

import {
  getDrawingColor,
  getNoteShape,
  type ChartDrawing,
  type DrawingPoint,
  type NoteShape,
} from "@/lib/trading/drawings";

export type DrawingTimeAxis = {
  firstTime: number;
  intervalSec: number;
};

export type DrawingBounds = {
  width: number;
  height: number;
};

export type PlainLineLabelPart = {
  text: string;
  color: string;
};

export type PlainLineLabel = {
  key: string;
  price: number;
  parts: readonly PlainLineLabelPart[];
};

type ScreenPoint = {
  x: number;
  y: number;
};

type DrawTarget = Parameters<IPrimitivePaneRenderer["draw"]>[0];
type PriceSeries = Pick<ISeriesApi<"Candlestick">, "priceToCoordinate">;

const NOTE_FONT =
  '700 11px "GeistSans", "GeistSans Fallback", ui-sans-serif, system-ui, sans-serif';
const LINE_LABEL_FONT =
  '700 9px "GeistSans", "GeistSans Fallback", ui-sans-serif, system-ui, sans-serif';
const NOTE_LINE_HEIGHT = 15;
const NOTE_PAD_X = 8;
const NOTE_PAD_Y = 6;
const NOTE_MAX_WIDTH = 220;
const NOTE_MIN_WIDTH = 60;
const NOTE_ANCHOR_WIDTH = 26;

let cachedMeasureContext: CanvasRenderingContext2D | null | undefined;

function getMeasureContext(): CanvasRenderingContext2D | null {
  if (typeof document === "undefined") {
    return null;
  }
  if (cachedMeasureContext === undefined) {
    cachedMeasureContext = document.createElement("canvas").getContext("2d");
  }
  return cachedMeasureContext;
}

function measureTextWidth(text: string, ctx: CanvasRenderingContext2D | null) {
  if (ctx) {
    ctx.font = NOTE_FONT;
    return ctx.measureText(text).width;
  }
  return text.length * 6.4;
}

function wrapNoteText(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) {
    return [""];
  }
  const ctx = getMeasureContext();
  const lines: string[] = [];
  for (const paragraph of trimmed.split(/\r?\n/)) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push("");
      continue;
    }
    let line = "";
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (measureTextWidth(candidate, ctx) <= NOTE_MAX_WIDTH) {
        line = candidate;
        continue;
      }
      if (line) {
        lines.push(line);
        line = "";
      }
      if (measureTextWidth(word, ctx) <= NOTE_MAX_WIDTH) {
        line = word;
        continue;
      }
      let chunk = "";
      for (const character of Array.from(word)) {
        const next = chunk + character;
        if (chunk && measureTextWidth(next, ctx) > NOTE_MAX_WIDTH) {
          lines.push(chunk);
          chunk = character;
        } else {
          chunk = next;
        }
      }
      line = chunk;
    }
    if (line) {
      lines.push(line);
    }
  }
  return lines.length > 0 ? lines : [""];
}

export type NoteLayout = {
  x: number;
  y: number;
  width: number;
  height: number;
  lines: string[];
  pinX: number;
  pinY: number;
  padX: number;
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export function noteLayoutAt(
  anchorX: number,
  anchorY: number,
  text: string,
  bounds: DrawingBounds,
  noteShape: NoteShape = "rounded",
): NoteLayout {
  const ctx = getMeasureContext();
  const lines = wrapNoteText(text);
  const maxLineWidth = lines.reduce(
    (widest, line) => Math.max(widest, measureTextWidth(line, ctx)),
    0,
  );
  const padX = noteShape === "pill" ? NOTE_PAD_X + 6 : NOTE_PAD_X;
  const width = clamp(
    maxLineWidth + padX * 2,
    NOTE_MIN_WIDTH,
    NOTE_MAX_WIDTH + (padX - NOTE_PAD_X) * 2,
  );
  const height = lines.length * NOTE_LINE_HEIGHT + NOTE_PAD_Y * 2;

  let x = anchorX + NOTE_ANCHOR_WIDTH;
  let y = anchorY - height - 8;
  if (x + width > bounds.width - 4) {
    x = anchorX - width - NOTE_ANCHOR_WIDTH;
  }
  if (y < 4) {
    y = anchorY + 12;
  }
  x = clamp(x, 4, Math.max(4, bounds.width - width - 4));
  y = clamp(y, 4, Math.max(4, bounds.height - height - 4));

  return {
    x,
    y,
    width,
    height,
    lines,
    pinX: anchorX,
    pinY: anchorY,
    padX,
  };
}

function chartLogicalMetrics(
  chart: IChartApi,
): { origin: number; spacing: number } | null {
  const timeScale = chart.timeScale();
  if (timeScale.width() <= 0) {
    return null;
  }
  const origin = timeScale.logicalToCoordinate(0 as Logical);
  const next = timeScale.logicalToCoordinate(1 as Logical);
  if (origin === null || next === null) {
    return null;
  }
  const spacing = next - origin;
  if (
    !Number.isFinite(origin) ||
    !Number.isFinite(spacing) ||
    Math.abs(spacing) < 1e-9
  ) {
    return null;
  }
  return { origin, spacing };
}

export function logicalToChartX(
  chart: IChartApi,
  logical: number,
): number | null {
  const metrics = chartLogicalMetrics(chart);
  if (!metrics) {
    return null;
  }
  return metrics.origin + logical * metrics.spacing;
}

export function chartXToLogical(
  chart: IChartApi,
  x: number,
): number | null {
  const metrics = chartLogicalMetrics(chart);
  if (!metrics) {
    return null;
  }
  return (x - metrics.origin) / metrics.spacing;
}

export function timeToChartX(
  chart: IChartApi,
  time: number,
  axis: DrawingTimeAxis,
): number | null {
  const timeScale = chart.timeScale();
  const direct = timeScale.timeToCoordinate(time as UTCTimestamp);
  if (direct !== null) {
    return direct;
  }
  if (!(axis.firstTime > 0) || !(axis.intervalSec > 0)) {
    return null;
  }
  const logical = (time - axis.firstTime) / axis.intervalSec;
  if (!Number.isFinite(logical)) {
    return null;
  }
  return logicalToChartX(chart, logical);
}

export function chartXToTime(
  chart: IChartApi,
  x: number,
  axis: DrawingTimeAxis,
): number | null {
  if (axis.firstTime > 0 && axis.intervalSec > 0) {
    const logical = chartXToLogical(chart, x);
    if (logical !== null) {
      const time = axis.firstTime + logical * axis.intervalSec;
      if (Number.isFinite(time)) {
        return time;
      }
    }
  }
  const direct = chart.timeScale().coordinateToTime(x);
  return typeof direct === "number" ? direct : null;
}

function screenPointOf(
  chart: IChartApi,
  series: PriceSeries,
  axis: DrawingTimeAxis,
  point: DrawingPoint,
): ScreenPoint | null {
  const x = timeToChartX(chart, point.time, axis);
  const y = series.priceToCoordinate(point.price);
  if (x === null || y === null) {
    return null;
  }
  return { x, y };
}

export function getDrawingHandlePositions(
  chart: IChartApi,
  series: PriceSeries,
  axis: DrawingTimeAxis,
  drawing: ChartDrawing,
  bounds: DrawingBounds,
): Array<ScreenPoint | null> {
  if (drawing.type === "horizontal") {
    const point = drawing.points[0];
    if (!point) {
      return [];
    }
    const y = series.priceToCoordinate(point.price);
    if (y === null) {
      return [];
    }
    const rawX = timeToChartX(chart, point.time, axis);
    const x = clamp(
      rawX ?? bounds.width / 2,
      12,
      Math.max(12, bounds.width - 12),
    );
    return [{ x, y }];
  }
  return drawing.points.map((point) =>
    screenPointOf(chart, series, axis, point),
  );
}

function distanceToSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) {
    return Math.hypot(px - x1, py - y1);
  }
  const t = clamp(((px - x1) * dx + (py - y1) * dy) / lengthSquared, 0, 1);
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function distanceToRay(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) {
    return Math.hypot(px - x1, py - y1);
  }
  const t = Math.max(0, ((px - x1) * dx + (py - y1) * dy) / lengthSquared);
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function extendRayToBounds(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  width: number,
  height: number,
): ScreenPoint {
  const dx = x2 - x1;
  const dy = y2 - y1;
  if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) {
    return { x: x2, y: y2 };
  }
  let t = Number.POSITIVE_INFINITY;
  if (dx > 1e-9) {
    t = Math.min(t, (width - x1) / dx);
  } else if (dx < -1e-9) {
    t = Math.min(t, (0 - x1) / dx);
  }
  if (dy > 1e-9) {
    t = Math.min(t, (height - y1) / dy);
  } else if (dy < -1e-9) {
    t = Math.min(t, (0 - y1) / dy);
  }
  if (!Number.isFinite(t) || t <= 0) {
    return { x: x2, y: y2 };
  }
  return { x: x1 + dx * t, y: y1 + dy * t };
}

export type DrawingHit = {
  drawing: ChartDrawing;
  handleIndex: number | null;
};

function hitTestDrawingBody(
  chart: IChartApi,
  series: PriceSeries,
  axis: DrawingTimeAxis,
  drawing: ChartDrawing,
  bounds: DrawingBounds,
  x: number,
  y: number,
  tolerance: number,
): boolean {
  if (x < 0 || y < 0 || x > bounds.width || y > bounds.height) {
    return false;
  }
  if (drawing.type === "horizontal") {
    const point = drawing.points[0];
    if (!point) {
      return false;
    }
    const lineY = series.priceToCoordinate(point.price);
    return lineY !== null && Math.abs(lineY - y) <= tolerance;
  }
  if (drawing.type === "note") {
    const anchor = drawing.points[0];
    if (!anchor) {
      return false;
    }
    const screen = screenPointOf(chart, series, axis, anchor);
    if (!screen) {
      return false;
    }
    const layout = noteLayoutAt(
      screen.x,
      screen.y,
      drawing.text ?? "",
      bounds,
      getNoteShape(drawing.noteShape),
    );
    if (
      x >= layout.x - 2 &&
      x <= layout.x + layout.width + 2 &&
      y >= layout.y - 2 &&
      y <= layout.y + layout.height + 2
    ) {
      return true;
    }
    return Math.hypot(x - screen.x, y - screen.y) <= tolerance + 2;
  }

  const first = drawing.points[0];
  const second = drawing.points[1];
  if (!first || !second) {
    return false;
  }
  const p1 = screenPointOf(chart, series, axis, first);
  const p2 = screenPointOf(chart, series, axis, second);
  if (!p1 || !p2) {
    return false;
  }
  if (drawing.type === "trend") {
    return distanceToSegment(x, y, p1.x, p1.y, p2.x, p2.y) <= tolerance;
  }
  if (drawing.type === "ray") {
    return distanceToRay(x, y, p1.x, p1.y, p2.x, p2.y) <= tolerance;
  }
  if (drawing.type === "rectangle") {
    const left = Math.min(p1.x, p2.x);
    const right = Math.max(p1.x, p2.x);
    const top = Math.min(p1.y, p2.y);
    const bottom = Math.max(p1.y, p2.y);
    if (x >= left && x <= right && y >= top && y <= bottom) {
      return true;
    }
    const nearVertical =
      (Math.abs(x - left) <= tolerance || Math.abs(x - right) <= tolerance) &&
      y >= top - tolerance &&
      y <= bottom + tolerance;
    const nearHorizontal =
      (Math.abs(y - top) <= tolerance || Math.abs(y - bottom) <= tolerance) &&
      x >= left - tolerance &&
      x <= right + tolerance;
    return nearVertical || nearHorizontal;
  }
  return false;
}

export function hitTestChartDrawing(params: {
  chart: IChartApi;
  series: PriceSeries;
  drawings: readonly ChartDrawing[];
  axis: DrawingTimeAxis;
  bounds: DrawingBounds;
  x: number;
  y: number;
  selectedId?: string | null;
  tolerance?: number;
}): DrawingHit | null {
  const {
    chart,
    series,
    drawings,
    axis,
    bounds,
    x,
    y,
    selectedId,
    tolerance = 8,
  } = params;

  if (selectedId) {
    const selected = drawings.find((drawing) => drawing.id === selectedId);
    if (selected) {
      const handles = getDrawingHandlePositions(
        chart,
        series,
        axis,
        selected,
        bounds,
      );
      for (let index = 0; index < handles.length; index += 1) {
        const handle = handles[index];
        if (
          handle &&
          Math.hypot(x - handle.x, y - handle.y) <= tolerance + 2
        ) {
          return { drawing: selected, handleIndex: index };
        }
      }
    }
  }

  for (let index = drawings.length - 1; index >= 0; index -= 1) {
    const drawing = drawings[index];
    if (
      hitTestDrawingBody(
        chart,
        series,
        axis,
        drawing,
        bounds,
        x,
        y,
        tolerance,
      )
    ) {
      return { drawing, handleIndex: null };
    }
  }
  return null;
}

function withAlpha(hex: string, alpha: number): string {
  const value = hex.replace("#", "");
  if (value.length !== 6) {
    return hex;
  }
  const red = Number.parseInt(value.slice(0, 2), 16);
  const green = Number.parseInt(value.slice(2, 4), 16);
  const blue = Number.parseInt(value.slice(4, 6), 16);
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}

function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function nearestPointOnRect(
  px: number,
  py: number,
  x: number,
  y: number,
  width: number,
  height: number,
): ScreenPoint {
  return {
    x: clamp(px, x, x + width),
    y: clamp(py, y, y + height),
  };
}

function nearestPointOnRoundedRect(
  px: number,
  py: number,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): ScreenPoint {
  const r = Math.min(Math.max(radius, 0), width / 2, height / 2);
  if (r <= 0.01) {
    return nearestPointOnRect(px, py, x, y, width, height);
  }
  const left = x + r;
  const right = x + width - r;
  const top = y + r;
  const bottom = y + height - r;
  let centerX: number;
  let centerY: number;
  if (px < left && py < top) {
    centerX = left;
    centerY = top;
  } else if (px > right && py < top) {
    centerX = right;
    centerY = top;
  } else if (px < left && py > bottom) {
    centerX = left;
    centerY = bottom;
  } else if (px > right && py > bottom) {
    centerX = right;
    centerY = bottom;
  } else {
    return nearestPointOnRect(px, py, x, y, width, height);
  }
  const dx = px - centerX;
  const dy = py - centerY;
  const length = Math.hypot(dx, dy);
  if (length < 1e-6) {
    return { x: centerX, y: centerY };
  }
  return {
    x: centerX + (dx / length) * r,
    y: centerY + (dy / length) * r,
  };
}

function noteShapeRadius(
  shape: NoteShape,
  width: number,
  height: number,
): number {
  if (shape === "rectangle") {
    return 0;
  }
  if (shape === "pill") {
    return Math.min(width, height) / 2;
  }
  return 7;
}

function noteShapePath(
  ctx: CanvasRenderingContext2D,
  layout: NoteLayout,
  shape: NoteShape,
) {
  if (shape === "rectangle") {
    ctx.beginPath();
    ctx.rect(layout.x, layout.y, layout.width, layout.height);
    return;
  }
  roundedRectPath(
    ctx,
    layout.x,
    layout.y,
    layout.width,
    layout.height,
    noteShapeRadius(shape, layout.width, layout.height),
  );
}

type PrimitiveState = {
  drawings: ChartDrawing[];
  selectedId: string | null;
  axis: DrawingTimeAxis;
  isLight: boolean;
};

export class ChartDrawingsPrimitive implements ISeriesPrimitive<Time> {
  private chart: IChartApi | null = null;
  private series: ISeriesApi<"Candlestick"> | null = null;
  private requestUpdate: (() => void) | null = null;
  private state: PrimitiveState = {
    drawings: [],
    selectedId: null,
    axis: { firstTime: 0, intervalSec: 0 },
    isLight: false,
  };
  private preview: ChartDrawing | null = null;
  private liveDrawing: ChartDrawing | null = null;
  private plainLabels: readonly PlainLineLabel[] = [];
  private readonly renderer: IPrimitivePaneRenderer = {
    draw: (target) => this.draw(target),
  };
  private readonly view: IPanePrimitivePaneView = {
    zOrder: () => "top",
    renderer: () => this.renderer,
  };
  private readonly views: readonly IPanePrimitivePaneView[] = [this.view];

  attached(params: SeriesAttachedParameter<Time>): void {
    this.chart = params.chart as unknown as IChartApi;
    this.series = params.series as unknown as ISeriesApi<"Candlestick">;
    this.requestUpdate = params.requestUpdate;
    this.requestUpdate();
  }

  detached(): void {
    this.chart = null;
    this.series = null;
    this.requestUpdate = null;
  }

  paneViews(): readonly IPanePrimitivePaneView[] {
    return this.views;
  }

  setData(next: Partial<PrimitiveState>): void {
    this.state = { ...this.state, ...next };
    this.requestUpdate?.();
  }

  setPreview(preview: ChartDrawing | null): void {
    if (this.preview === preview) {
      return;
    }
    this.preview = preview;
    this.requestUpdate?.();
  }

  setLiveDrawing(drawing: ChartDrawing | null): void {
    if (this.liveDrawing === drawing) {
      return;
    }
    this.liveDrawing = drawing;
    this.requestUpdate?.();
  }

  setPlainLabels(labels: readonly PlainLineLabel[]): void {
    if (
      labels.length === this.plainLabels.length &&
      labels.every((label, index) => {
        const current = this.plainLabels[index];
        return (
          current.key === label.key &&
          current.price === label.price &&
          current.parts.length === label.parts.length &&
          current.parts.every((part, partIndex) => {
            const next = label.parts[partIndex];
            return part.text === next.text && part.color === next.color;
          })
        );
      })
    ) {
      return;
    }
    this.plainLabels = labels;
    this.requestUpdate?.();
  }

  private boundsFor(mediaWidth: number, mediaHeight: number): DrawingBounds {
    const chart = this.chart;
    if (!chart) {
      return { width: mediaWidth, height: mediaHeight };
    }
    const plotWidth = chart.timeScale().width() || mediaWidth;
    const paneHeight = chart.panes()[0]?.getHeight() ?? mediaHeight;
    return {
      width: Math.min(mediaWidth, plotWidth),
      height: Math.min(mediaHeight, paneHeight),
    };
  }

  private draw(target: DrawTarget): void {
    const chart = this.chart;
    const series = this.series;
    if (!chart || !series) {
      return;
    }
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      const bounds = this.boundsFor(mediaSize.width, mediaSize.height);
      const live = this.liveDrawing;
      const drawings = live
        ? this.state.drawings.map((drawing) =>
            drawing.id === live.id ? live : drawing,
          )
        : this.state.drawings;
      if (drawings.length === 0 && !this.preview && this.plainLabels.length === 0) {
        return;
      }

      ctx.save();
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.rect(0, 0, bounds.width, bounds.height);
      ctx.clip();

      for (const drawing of drawings) {
        this.drawDrawing(
          ctx,
          chart,
          series,
          bounds,
          drawing,
          drawing.id === this.state.selectedId,
          false,
        );
      }
      if (this.preview) {
        this.drawDrawing(ctx, chart, series, bounds, this.preview, false, true);
      }

      const selected = drawings.find(
        (drawing) => drawing.id === this.state.selectedId,
      );
      if (selected) {
        this.drawHandles(ctx, chart, series, bounds, selected);
      }
      this.drawPlainLabels(ctx, series, bounds);
      ctx.restore();
    });
  }

  private drawPlainLabels(
    ctx: CanvasRenderingContext2D,
    series: ISeriesApi<"Candlestick">,
    bounds: DrawingBounds,
  ): void {
    if (this.plainLabels.length === 0) {
      return;
    }
    ctx.save();
    ctx.font = LINE_LABEL_FONT;
    ctx.textAlign = "left";
    for (const label of this.plainLabels) {
      const y = series.priceToCoordinate(label.price);
      if (y === null || y < -24 || y > bounds.height + 24) {
        continue;
      }
      const aboveLine = y - 4 >= 10;
      ctx.textBaseline = aboveLine ? "bottom" : "top";
      const textY = aboveLine ? y - 4 : y + 4;
      const totalWidth = label.parts.reduce(
        (width, part) => width + ctx.measureText(part.text).width,
        0,
      );
      let x = bounds.width - 6 - totalWidth;
      for (const part of label.parts) {
        ctx.fillStyle = part.color;
        ctx.fillText(part.text, x, textY);
        x += ctx.measureText(part.text).width;
      }
    }
    ctx.restore();
  }

  private drawDrawing(
    ctx: CanvasRenderingContext2D,
    chart: IChartApi,
    series: ISeriesApi<"Candlestick">,
    bounds: DrawingBounds,
    drawing: ChartDrawing,
    selected: boolean,
    preview: boolean,
  ): void {
    const color = getDrawingColor(drawing.color, this.state.isLight);
    const axis = this.state.axis;

    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;

    if (drawing.type === "horizontal") {
      const point = drawing.points[0];
      const y = point ? series.priceToCoordinate(point.price) : null;
      if (y === null) {
        ctx.restore();
        return;
      }
      ctx.lineWidth = selected ? 2.5 : 2;
      if (preview) {
        ctx.setLineDash([5, 4]);
      }
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(bounds.width, y);
      ctx.stroke();
      ctx.restore();
      return;
    }

    if (drawing.type === "note") {
      const anchor = drawing.points[0];
      const screen = anchor
        ? screenPointOf(chart, series, axis, anchor)
        : null;
      if (!screen) {
        ctx.restore();
        return;
      }
      const noteShape = getNoteShape(drawing.noteShape);
      const layout = noteLayoutAt(
        screen.x,
        screen.y,
        drawing.text ?? "",
        bounds,
        noteShape,
      );
      const attach = nearestPointOnRoundedRect(
        layout.pinX,
        layout.pinY,
        layout.x,
        layout.y,
        layout.width,
        layout.height,
        noteShapeRadius(noteShape, layout.width, layout.height),
      );

      ctx.lineWidth = selected ? 2 : 1.5;
      ctx.beginPath();
      ctx.moveTo(layout.pinX, layout.pinY);
      ctx.lineTo(attach.x, attach.y);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(layout.pinX, layout.pinY, selected ? 5 : 4.5, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = this.state.isLight ? "#FFFFFF" : "#081018";
      ctx.stroke();

      ctx.fillStyle = this.state.isLight
        ? "rgba(255, 255, 255, 0.96)"
        : "rgba(13, 18, 30, 0.95)";
      ctx.strokeStyle = color;
      ctx.lineWidth = selected ? 2 : 1.5;
      noteShapePath(ctx, layout, noteShape);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = this.state.isLight ? "#111827" : "#F8FAFC";
      ctx.font = NOTE_FONT;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      layout.lines.forEach((line, index) => {
        ctx.fillText(
          line,
          layout.x + layout.padX,
          layout.y + NOTE_PAD_Y + NOTE_LINE_HEIGHT * index + NOTE_LINE_HEIGHT / 2,
        );
      });
      ctx.restore();
      return;
    }

    const first = drawing.points[0];
    const second = drawing.points[1];
    if (!first || !second) {
      ctx.restore();
      return;
    }
    const p1 = screenPointOf(chart, series, axis, first);
    const p2 = screenPointOf(chart, series, axis, second);
    if (!p1 || !p2) {
      ctx.restore();
      return;
    }

    ctx.lineWidth = selected ? 2.5 : 2;
    if (preview) {
      ctx.setLineDash([5, 4]);
    }

    if (drawing.type === "rectangle") {
      const left = Math.min(p1.x, p2.x);
      const right = Math.max(p1.x, p2.x);
      const top = Math.min(p1.y, p2.y);
      const bottom = Math.max(p1.y, p2.y);
      ctx.fillStyle = withAlpha(
        color,
        preview ? 0.08 : selected ? 0.16 : 0.12,
      );
      ctx.fillRect(left, top, right - left, bottom - top);
      ctx.strokeRect(left, top, right - left, bottom - top);
    } else {
      const end =
        drawing.type === "ray"
          ? extendRayToBounds(p1.x, p1.y, p2.x, p2.y, bounds.width, bounds.height)
          : p2;
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(end.x, end.y);
      ctx.stroke();
    }

    if (preview) {
      ctx.setLineDash([]);
      for (const point of [p1, p2]) {
        ctx.beginPath();
        ctx.arc(point.x, point.y, 3.5, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = this.state.isLight ? "#FFFFFF" : "#081018";
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  private drawHandles(
    ctx: CanvasRenderingContext2D,
    chart: IChartApi,
    series: ISeriesApi<"Candlestick">,
    bounds: DrawingBounds,
    drawing: ChartDrawing,
  ): void {
    const color = getDrawingColor(drawing.color, this.state.isLight);
    const handles = getDrawingHandlePositions(
      chart,
      series,
      this.state.axis,
      drawing,
      bounds,
    );
    for (const handle of handles) {
      if (!handle) {
        continue;
      }
      ctx.save();
      ctx.beginPath();
      ctx.arc(handle.x, handle.y, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = this.state.isLight ? "#FFFFFF" : "#081018";
      ctx.stroke();
      ctx.restore();
    }
  }
}
