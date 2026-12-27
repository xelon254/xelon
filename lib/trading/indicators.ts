import type { Candle } from "../services/types";

export type IndicatorId =
  | "sma"
  | "ema"
  | "bollinger"
  | "rsi"
  | "macd"
  | "atr"
  | "stochastic";

export type IndicatorPlacement = "overlay" | "pane";

export type IndicatorColor = {
  dark: string;
  light: string;
};

export type IndicatorParamSpec = {
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
  default: number;
  decimals?: number;
};

export type IndicatorPlotMeta = {
  key: string;
  label: string;
  kind: "line" | "histogram";
  color?: IndicatorColor;
  width?: 1 | 2 | 3;
  dashed?: boolean;
};

export type IndicatorDefinition = {
  id: IndicatorId;
  name: string;
  shortName: string;
  description: string;
  placement: IndicatorPlacement;
  params: IndicatorParamSpec[];
  plots: IndicatorPlotMeta[];
  levels?: { value: number }[];
  fixedRange?: { min: number; max: number };
};

export type IndicatorConfig = {
  id: IndicatorId;
  params: Record<string, number>;
};

export type IndicatorPrefs = Partial<Record<IndicatorId, Record<string, number>>>;

export type IndicatorPoint = {
  time: number;
  value: number;
};

export type ComputedPlot = {
  key: string;
  label: string;
  kind: "line" | "histogram";
  color?: IndicatorColor;
  width?: 1 | 2 | 3;
  dashed?: boolean;
  points: IndicatorPoint[];
};

export type ComputedIndicator = {
  id: IndicatorId;
  name: string;
  shortName: string;
  placement: IndicatorPlacement;
  title: string;
  plots: ComputedPlot[];
  levels?: { value: number }[];
  fixedRange?: { min: number; max: number };
};

export const INDICATORS_STORAGE_KEY = "xelon:chart-indicators";

export const INDICATOR_DEFINITIONS: IndicatorDefinition[] = [
  {
    id: "sma",
    name: "Simple Moving Average",
    shortName: "SMA",
    description: "Average close over the chosen period.",
    placement: "overlay",
    params: [
      { key: "period", label: "Period", min: 2, max: 100, step: 1, default: 20 },
    ],
    plots: [
      {
        key: "sma",
        label: "SMA",
        kind: "line",
        width: 2,
        color: { dark: "#FBBF24", light: "#B45309" },
      },
    ],
  },
  {
    id: "ema",
    name: "Exponential Moving Average",
    shortName: "EMA",
    description: "Weighted average that reacts faster to recent closes.",
    placement: "overlay",
    params: [
      { key: "period", label: "Period", min: 2, max: 100, step: 1, default: 50 },
    ],
    plots: [
      {
        key: "ema",
        label: "EMA",
        kind: "line",
        width: 2,
        color: { dark: "#60A5FA", light: "#1D4ED8" },
      },
    ],
  },
  {
    id: "bollinger",
    name: "Bollinger Bands",
    shortName: "BB",
    description: "Volatility bands placed above and below a moving average.",
    placement: "overlay",
    params: [
      { key: "period", label: "Period", min: 2, max: 100, step: 1, default: 20 },
      {
        key: "stdDev",
        label: "Std dev",
        min: 0.5,
        max: 5,
        step: 0.1,
        default: 2,
        decimals: 1,
      },
    ],
    plots: [
      {
        key: "upper",
        label: "U",
        kind: "line",
        width: 1,
        color: { dark: "#C4B5FD", light: "#7C3AED" },
      },
      {
        key: "middle",
        label: "M",
        kind: "line",
        width: 1,
        dashed: true,
        color: { dark: "#FBBF24", light: "#B45309" },
      },
      {
        key: "lower",
        label: "L",
        kind: "line",
        width: 1,
        color: { dark: "#C4B5FD", light: "#7C3AED" },
      },
    ],
  },
  {
    id: "rsi",
    name: "Relative Strength Index",
    shortName: "RSI",
    description: "Momentum oscillator from 0 to 100 with 30/70 guide levels.",
    placement: "pane",
    params: [
      { key: "period", label: "Period", min: 2, max: 50, step: 1, default: 14 },
    ],
    plots: [
      {
        key: "rsi",
        label: "RSI",
        kind: "line",
        width: 2,
        color: { dark: "#F472B6", light: "#BE185D" },
      },
    ],
    levels: [{ value: 30 }, { value: 70 }],
    fixedRange: { min: 0, max: 100 },
  },
  {
    id: "macd",
    name: "MACD",
    shortName: "MACD",
    description: "Fast/slow EMA spread with a signal line and histogram.",
    placement: "pane",
    params: [
      { key: "fast", label: "Fast", min: 2, max: 50, step: 1, default: 12 },
      { key: "slow", label: "Slow", min: 3, max: 60, step: 1, default: 26 },
      { key: "signal", label: "Signal", min: 2, max: 30, step: 1, default: 9 },
    ],
    plots: [
      { key: "histogram", label: "Hist", kind: "histogram" },
      {
        key: "macd",
        label: "MACD",
        kind: "line",
        width: 2,
        color: { dark: "#38BDF8", light: "#0369A1" },
      },
      {
        key: "signal",
        label: "Signal",
        kind: "line",
        width: 1,
        color: { dark: "#FBBF24", light: "#B45309" },
      },
    ],
    levels: [{ value: 0 }],
  },
  {
    id: "atr",
    name: "Average True Range",
    shortName: "ATR",
    description: "Recent volatility measured in price terms.",
    placement: "pane",
    params: [
      { key: "period", label: "Period", min: 2, max: 50, step: 1, default: 14 },
    ],
    plots: [
      {
        key: "atr",
        label: "ATR",
        kind: "line",
        width: 2,
        color: { dark: "#34D399", light: "#047857" },
      },
    ],
  },
  {
    id: "stochastic",
    name: "Stochastic Oscillator",
    shortName: "STOCH",
    description: "Close relative to its recent high–low range, with 20/80 levels.",
    placement: "pane",
    params: [
      { key: "k", label: "K period", min: 2, max: 50, step: 1, default: 14 },
      { key: "d", label: "D period", min: 1, max: 20, step: 1, default: 3 },
      { key: "smooth", label: "Smooth", min: 1, max: 20, step: 1, default: 3 },
    ],
    plots: [
      {
        key: "k",
        label: "K",
        kind: "line",
        width: 2,
        color: { dark: "#60A5FA", light: "#1D4ED8" },
      },
      {
        key: "d",
        label: "D",
        kind: "line",
        width: 1,
        color: { dark: "#F472B6", light: "#BE185D" },
      },
    ],
    levels: [{ value: 20 }, { value: 80 }],
    fixedRange: { min: 0, max: 100 },
  },
];

const DEFINITIONS_BY_ID = new Map(
  INDICATOR_DEFINITIONS.map((definition) => [definition.id, definition]),
);

export function getIndicatorDefinition(
  id: IndicatorId | string,
): IndicatorDefinition | undefined {
  return DEFINITIONS_BY_ID.get(id as IndicatorId);
}

function roundToDecimals(value: number, decimals: number): number {
  return Number(value.toFixed(decimals));
}

export function clampIndicatorParam(
  spec: IndicatorParamSpec,
  value: number,
): number {
  const decimals =
    spec.decimals ?? (Number.isInteger(spec.step) ? 0 : 1);
  const snapped =
    spec.step > 0 ? Math.round(value / spec.step) * spec.step : value;
  const bounded = Math.min(spec.max, Math.max(spec.min, snapped));
  return roundToDecimals(bounded, decimals);
}

export function defaultIndicatorParams(
  id: IndicatorId,
): Record<string, number> {
  const definition = getIndicatorDefinition(id);
  if (!definition) {
    return {};
  }
  const params: Record<string, number> = {};
  for (const spec of definition.params) {
    params[spec.key] = spec.default;
  }
  return params;
}

export function normalizeIndicatorParams(
  id: IndicatorId,
  raw: unknown,
): Record<string, number> {
  const definition = getIndicatorDefinition(id);
  if (!definition) {
    return {};
  }
  const source =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const params: Record<string, number> = {};
  for (const spec of definition.params) {
    const rawValue = source[spec.key];
    const parsed =
      typeof rawValue === "number"
        ? rawValue
        : typeof rawValue === "string"
          ? Number.parseFloat(rawValue)
          : Number.NaN;
    params[spec.key] = Number.isFinite(parsed)
      ? clampIndicatorParam(spec, parsed)
      : spec.default;
  }
  return params;
}

export function normalizeIndicatorPrefs(raw: unknown): IndicatorPrefs {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  const source = raw as Record<string, unknown>;
  const prefs: IndicatorPrefs = {};
  for (const definition of INDICATOR_DEFINITIONS) {
    if (!Object.prototype.hasOwnProperty.call(source, definition.id)) {
      continue;
    }
    const value = source[definition.id];
    if (value === true) {
      prefs[definition.id] = defaultIndicatorParams(definition.id);
      continue;
    }
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      continue;
    }
    prefs[definition.id] = normalizeIndicatorParams(definition.id, value);
  }
  return prefs;
}

export function withIndicatorEnabled(
  prefs: IndicatorPrefs,
  id: IndicatorId,
  enabled: boolean,
): IndicatorPrefs {
  const current = normalizeIndicatorPrefs(prefs);
  if (enabled) {
    if (current[id]) {
      return current;
    }
    return { ...current, [id]: defaultIndicatorParams(id) };
  }
  if (!current[id]) {
    return current;
  }
  const next = { ...current };
  delete next[id];
  return next;
}

export function withIndicatorParam(
  prefs: IndicatorPrefs,
  id: IndicatorId,
  key: string,
  value: number,
): IndicatorPrefs {
  const current = normalizeIndicatorPrefs(prefs);
  const definition = getIndicatorDefinition(id);
  if (!definition || !current[id]) {
    return current;
  }
  const spec = definition.params.find((item) => item.key === key);
  if (!spec || !Number.isFinite(value)) {
    return current;
  }
  return {
    ...current,
    [id]: {
      ...current[id],
      [key]: clampIndicatorParam(spec, value),
    },
  };
}

export function buildIndicatorConfigs(
  prefs: IndicatorPrefs,
): IndicatorConfig[] {
  const normalized = normalizeIndicatorPrefs(prefs);
  const configs: IndicatorConfig[] = [];
  for (const definition of INDICATOR_DEFINITIONS) {
    const params = normalized[definition.id];
    if (params) {
      configs.push({ id: definition.id, params });
    }
  }
  return configs;
}

function formatParamNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : String(value);
}

export function indicatorTitle(
  id: IndicatorId,
  params: Record<string, number>,
): string {
  switch (id) {
    case "sma":
      return `SMA ${params.period}`;
    case "ema":
      return `EMA ${params.period}`;
    case "bollinger":
      return `BB ${params.period} ${formatParamNumber(params.stdDev)}`;
    case "rsi":
      return `RSI ${params.period}`;
    case "macd":
      return `MACD ${params.fast} ${params.slow} ${params.signal}`;
    case "atr":
      return `ATR ${params.period}`;
    case "stochastic":
      return `Stoch ${params.k} ${params.d} ${params.smooth}`;
  }
}

function emptySeries(length: number): (number | null)[] {
  return new Array<number | null>(length).fill(null);
}

export function smaValues(
  values: number[],
  period: number,
): (number | null)[] {
  const length = values.length;
  const window = Math.max(1, Math.floor(period));
  const result = emptySeries(length);
  let sum = 0;
  for (let index = 0; index < length; index += 1) {
    sum += values[index];
    if (index >= window) {
      sum -= values[index - window];
    }
    if (index >= window - 1) {
      result[index] = sum / window;
    }
  }
  return result;
}

export function emaValues(
  values: number[],
  period: number,
): (number | null)[] {
  const length = values.length;
  const window = Math.max(1, Math.floor(period));
  const result = emptySeries(length);
  if (length < window) {
    return result;
  }
  let seed = 0;
  for (let index = 0; index < window; index += 1) {
    seed += values[index];
  }
  let ema = seed / window;
  result[window - 1] = ema;
  const multiplier = 2 / (window + 1);
  for (let index = window; index < length; index += 1) {
    ema = values[index] * multiplier + ema * (1 - multiplier);
    result[index] = ema;
  }
  return result;
}

function smaNullable(
  values: (number | null)[],
  period: number,
): (number | null)[] {
  const window = Math.max(1, Math.floor(period));
  const result = emptySeries(values.length);
  const queue: number[] = [];
  let sum = 0;
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];
    if (value === null || !Number.isFinite(value)) {
      queue.length = 0;
      sum = 0;
      continue;
    }
    queue.push(value);
    sum += value;
    if (queue.length > window) {
      sum -= queue.shift() as number;
    }
    if (queue.length === window) {
      result[index] = sum / window;
    }
  }
  return result;
}

export function bollingerValues(
  values: number[],
  period: number,
  stdDev: number,
): {
  middle: (number | null)[];
  upper: (number | null)[];
  lower: (number | null)[];
} {
  const window = Math.max(1, Math.floor(period));
  const middle = smaValues(values, window);
  const upper = emptySeries(values.length);
  const lower = emptySeries(values.length);
  const deviation = Number.isFinite(stdDev) ? Math.abs(stdDev) : 2;
  for (let index = window - 1; index < values.length; index += 1) {
    const mean = middle[index];
    if (mean === null) {
      continue;
    }
    let variance = 0;
    for (let cursor = index - window + 1; cursor <= index; cursor += 1) {
      const diff = values[cursor] - mean;
      variance += diff * diff;
    }
    const spread = Math.sqrt(variance / window) * deviation;
    upper[index] = mean + spread;
    lower[index] = mean - spread;
  }
  return { middle, upper, lower };
}

function rsiFromAverages(averageGain: number, averageLoss: number): number {
  if (averageLoss === 0) {
    return averageGain === 0 ? 50 : 100;
  }
  const relativeStrength = averageGain / averageLoss;
  return 100 - 100 / (1 + relativeStrength);
}

export function rsiValues(
  closes: number[],
  period: number,
): (number | null)[] {
  const window = Math.max(1, Math.floor(period));
  const result = emptySeries(closes.length);
  if (closes.length <= window) {
    return result;
  }
  let gainSum = 0;
  let lossSum = 0;
  for (let index = 1; index <= window; index += 1) {
    const change = closes[index] - closes[index - 1];
    if (change >= 0) {
      gainSum += change;
    } else {
      lossSum -= change;
    }
  }
  let averageGain = gainSum / window;
  let averageLoss = lossSum / window;
  result[window] = rsiFromAverages(averageGain, averageLoss);

  for (let index = window + 1; index < closes.length; index += 1) {
    const change = closes[index] - closes[index - 1];
    const gain = change > 0 ? change : 0;
    const loss = change < 0 ? -change : 0;
    averageGain = (averageGain * (window - 1) + gain) / window;
    averageLoss = (averageLoss * (window - 1) + loss) / window;
    result[index] = rsiFromAverages(averageGain, averageLoss);
  }
  return result;
}

export function macdValues(
  closes: number[],
  fast: number,
  slow: number,
  signal: number,
): {
  macd: (number | null)[];
  signal: (number | null)[];
  histogram: (number | null)[];
} {
  const fastEma = emaValues(closes, fast);
  const slowEma = emaValues(closes, slow);
  const macd = emptySeries(closes.length);
  for (let index = 0; index < closes.length; index += 1) {
    const fastValue = fastEma[index];
    const slowValue = slowEma[index];
    if (fastValue !== null && slowValue !== null) {
      macd[index] = fastValue - slowValue;
    }
  }
  const signalValues = emaOnNullable(macd, signal);
  const histogram = emptySeries(closes.length);
  for (let index = 0; index < closes.length; index += 1) {
    const macdValue = macd[index];
    const signalValue = signalValues[index];
    if (macdValue !== null && signalValue !== null) {
      histogram[index] = macdValue - signalValue;
    }
  }
  return { macd, signal: signalValues, histogram };
}

function emaOnNullable(
  values: (number | null)[],
  period: number,
): (number | null)[] {
  const result = emptySeries(values.length);
  let start = -1;
  for (let index = 0; index < values.length; index += 1) {
    if (values[index] !== null) {
      start = index;
      break;
    }
  }
  if (start < 0) {
    return result;
  }
  const compact: number[] = [];
  for (let index = start; index < values.length; index += 1) {
    const value = values[index];
    if (value !== null) {
      compact.push(value);
    }
  }
  const ema = emaValues(compact, period);
  for (let index = 0; index < ema.length; index += 1) {
    result[start + index] = ema[index];
  }
  return result;
}

export function atrValues(
  candles: Candle[],
  period: number,
): (number | null)[] {
  const window = Math.max(1, Math.floor(period));
  const result = emptySeries(candles.length);
  if (candles.length < window) {
    return result;
  }
  const trueRanges: number[] = [];
  for (let index = 0; index < candles.length; index += 1) {
    const candle = candles[index];
    if (index === 0) {
      trueRanges.push(candle.high - candle.low);
      continue;
    }
    const previousClose = candles[index - 1].close;
    trueRanges.push(
      Math.max(
        candle.high - candle.low,
        Math.abs(candle.high - previousClose),
        Math.abs(candle.low - previousClose),
      ),
    );
  }
  let seed = 0;
  for (let index = 0; index < window; index += 1) {
    seed += trueRanges[index];
  }
  let atr = seed / window;
  result[window - 1] = atr;
  for (let index = window; index < candles.length; index += 1) {
    atr = (atr * (window - 1) + trueRanges[index]) / window;
    result[index] = atr;
  }
  return result;
}

export function stochasticValues(
  candles: Candle[],
  kPeriod: number,
  dPeriod: number,
  smooth: number,
): { k: (number | null)[]; d: (number | null)[] } {
  const kWindow = Math.max(1, Math.floor(kPeriod));
  const dWindow = Math.max(1, Math.floor(dPeriod));
  const smoothWindow = Math.max(1, Math.floor(smooth));
  const raw = emptySeries(candles.length);
  for (let index = kWindow - 1; index < candles.length; index += 1) {
    let highest = -Infinity;
    let lowest = Infinity;
    for (let cursor = index - kWindow + 1; cursor <= index; cursor += 1) {
      const candle = candles[cursor];
      if (candle.high > highest) {
        highest = candle.high;
      }
      if (candle.low < lowest) {
        lowest = candle.low;
      }
    }
    const range = highest - lowest;
    raw[index] =
      range === 0 ? 50 : ((candles[index].close - lowest) / range) * 100;
  }
  const k = smaNullable(raw, smoothWindow);
  const d = smaNullable(k, dWindow);
  return { k, d };
}

function toPoints(
  candles: Candle[],
  values: (number | null)[],
): IndicatorPoint[] {
  const points: IndicatorPoint[] = [];
  const length = Math.min(candles.length, values.length);
  for (let index = 0; index < length; index += 1) {
    const value = values[index];
    if (value !== null && Number.isFinite(value)) {
      points.push({ time: candles[index].time, value });
    }
  }
  return points;
}

export function computeIndicator(
  candles: Candle[],
  config: IndicatorConfig,
): ComputedIndicator | null {
  const definition = getIndicatorDefinition(config.id);
  if (!definition) {
    return null;
  }
  const params = normalizeIndicatorParams(config.id, config.params);
  const closes = candles.map((candle) => candle.close);
  let valuesByPlot: Record<string, (number | null)[]>;

  switch (config.id) {
    case "sma": {
      valuesByPlot = { sma: smaValues(closes, params.period) };
      break;
    }
    case "ema": {
      valuesByPlot = { ema: emaValues(closes, params.period) };
      break;
    }
    case "bollinger": {
      valuesByPlot = bollingerValues(closes, params.period, params.stdDev);
      break;
    }
    case "rsi": {
      valuesByPlot = { rsi: rsiValues(closes, params.period) };
      break;
    }
    case "macd": {
      const macd = macdValues(closes, params.fast, params.slow, params.signal);
      valuesByPlot = {
        macd: macd.macd,
        signal: macd.signal,
        histogram: macd.histogram,
      };
      break;
    }
    case "atr": {
      valuesByPlot = { atr: atrValues(candles, params.period) };
      break;
    }
    case "stochastic": {
      const stochastic = stochasticValues(
        candles,
        params.k,
        params.d,
        params.smooth,
      );
      valuesByPlot = { k: stochastic.k, d: stochastic.d };
      break;
    }
  }

  const plots: ComputedPlot[] = definition.plots.map((meta) => {
    const plot: ComputedPlot = {
      key: meta.key,
      label: meta.label,
      kind: meta.kind,
      points: toPoints(candles, valuesByPlot[meta.key] ?? []),
    };
    if (meta.color) {
      plot.color = meta.color;
    }
    if (meta.width) {
      plot.width = meta.width;
    }
    if (meta.dashed) {
      plot.dashed = true;
    }
    return plot;
  });

  return {
    id: definition.id,
    name: definition.name,
    shortName: definition.shortName,
    placement: definition.placement,
    title: indicatorTitle(definition.id, params),
    plots,
    levels: definition.levels,
    fixedRange: definition.fixedRange,
  };
}

export function computeIndicators(
  candles: Candle[],
  configs: IndicatorConfig[],
): ComputedIndicator[] {
  const indicators: ComputedIndicator[] = [];
  for (const config of configs) {
    const computed = computeIndicator(candles, config);
    if (computed) {
      indicators.push(computed);
    }
  }
  return indicators;
}
