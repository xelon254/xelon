import type {
  IChartApi,
  IPanePrimitivePaneView,
  IPrimitivePaneRenderer,
  ISeriesApi,
  ISeriesPrimitive,
  Logical,
  SeriesAttachedParameter,
  Time,
} from "lightweight-charts";

type DrawTarget = Parameters<IPrimitivePaneRenderer["draw"]>[0];

const TARGET_SPACING_PX = 84;
const DASH_PATTERN = [4, 4] as const;
const NICE_STEPS = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10] as const;

function niceBarStep(rawStep: number): number {
  if (!Number.isFinite(rawStep) || rawStep <= 1) {
    return 1;
  }
  const exponent = Math.floor(Math.log10(rawStep));
  const base = Math.pow(10, exponent);
  const fraction = rawStep / base;
  let chosen = NICE_STEPS[NICE_STEPS.length - 1];
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const candidate of NICE_STEPS) {
    const distance = Math.abs(candidate - fraction);
    if (distance < bestDistance) {
      bestDistance = distance;
      chosen = candidate;
    }
  }
  return Math.max(1, Math.round(chosen * base));
}

/**
 * Evenly spaced dashed grid with square cells: vertical spacing is locked to
 * bars and horizontal spacing follows the price scale at the same pixel gap.
 */
export class ChartSquareGridPrimitive implements ISeriesPrimitive<Time> {
  private chart: IChartApi | null = null;
  private series: ISeriesApi<"Candlestick", Time> | null = null;
  private requestUpdate: (() => void) | null = null;
  private readonly color: string;
  private readonly renderer: IPrimitivePaneRenderer = {
    draw: (target) => this.draw(target),
  };
  private readonly view: IPanePrimitivePaneView = {
    zOrder: () => "bottom",
    renderer: () => this.renderer,
  };
  private readonly views: readonly IPanePrimitivePaneView[] = [this.view];

  constructor(color: string) {
    this.color = color;
  }

  attached(params: SeriesAttachedParameter<Time>): void {
    this.chart = params.chart as unknown as IChartApi;
    this.series = params.series as unknown as ISeriesApi<"Candlestick", Time>;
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

  private draw(target: DrawTarget): void {
    const chart = this.chart;
    const series = this.series;
    if (!chart || !series) {
      return;
    }
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      const timeScale = chart.timeScale();
      const width = Math.min(mediaSize.width, timeScale.width() || mediaSize.width);
      const height = Math.min(
        mediaSize.height,
        chart.panes()[0]?.getHeight() ?? mediaSize.height,
      );
      if (width <= 0 || height <= 0) {
        return;
      }

      const origin = timeScale.logicalToCoordinate(0 as Logical);
      const next = timeScale.logicalToCoordinate(1 as Logical);
      const range = timeScale.getVisibleLogicalRange();
      if (origin === null || next === null || !range) {
        return;
      }
      const spacing = next - origin;
      if (!Number.isFinite(spacing) || Math.abs(spacing) < 1e-9) {
        return;
      }

      const barStep = niceBarStep(TARGET_SPACING_PX / Math.abs(spacing));
      const verticalGap = Math.abs(spacing) * barStep;
      const start = Math.ceil(range.from / barStep) * barStep;
      const end = Math.floor(range.to / barStep) * barStep;
      if (!Number.isFinite(start) || !Number.isFinite(end) || start > end) {
        return;
      }

      const topPrice = series.coordinateToPrice(0);
      const bottomPrice = series.coordinateToPrice(height);
      const priceSpan =
        topPrice !== null && bottomPrice !== null
          ? Math.abs(topPrice - bottomPrice)
          : 0;
      const priceStep =
        priceSpan > 0 ? verticalGap * (priceSpan / height) : 0;

      ctx.save();
      ctx.strokeStyle = this.color;
      ctx.lineWidth = 1;
      ctx.setLineDash([...DASH_PATTERN]);
      ctx.beginPath();
      for (let logical = start; logical <= end + 1e-9; logical += barStep) {
        const x = origin + logical * spacing;
        if (x < 0 || x > width) {
          continue;
        }
        const px = Math.round(x) + 0.5;
        ctx.moveTo(px, 0);
        ctx.lineTo(px, height);
      }

      if (
        Number.isFinite(priceStep) &&
        priceStep > 0 &&
        topPrice !== null &&
        bottomPrice !== null
      ) {
        const minPrice = Math.min(topPrice, bottomPrice);
        const maxPrice = Math.max(topPrice, bottomPrice);
        const firstIndex = Math.ceil(minPrice / priceStep);
        const lastIndex = Math.floor(maxPrice / priceStep);
        for (let index = firstIndex; index <= lastIndex; index += 1) {
          const y = series.priceToCoordinate(index * priceStep);
          if (y === null || y < 0 || y > height) {
            continue;
          }
          const py = Math.round(y) + 0.5;
          ctx.moveTo(0, py);
          ctx.lineTo(width, py);
        }
      }

      ctx.stroke();
      ctx.restore();
    });
  }
}
