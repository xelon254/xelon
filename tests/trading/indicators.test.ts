import { describe, expect, it } from "vitest";

import type { Candle } from "../../lib/services/types";
import {
  atrValues,
  bollingerValues,
  buildIndicatorConfigs,
  clampIndicatorParam,
  computeIndicators,
  emaValues,
  getIndicatorDefinition,
  macdValues,
  normalizeIndicatorPrefs,
  rsiValues,
  smaValues,
  stochasticValues,
  withIndicatorEnabled,
  withIndicatorParam,
} from "../../lib/trading/indicators";

function candlesFromCloses(closes: number[]): Candle[] {
  return closes.map((close, index) => ({
    time: 1_700_000_000 + index * 60,
    open: index === 0 ? close : closes[index - 1],
    high: close + 1,
    low: close - 1,
    close,
  }));
}

describe("smaValues", () => {
  it("returns a rolling average after the warm-up window", () => {
    expect(smaValues([1, 2, 3, 4, 5], 3)).toEqual([null, null, 2, 3, 4]);
  });

  it("returns all nulls when there are fewer values than the period", () => {
    expect(smaValues([1, 2], 3)).toEqual([null, null]);
  });
});

describe("emaValues", () => {
  it("seeds with an SMA and then applies the smoothing multiplier", () => {
    expect(emaValues([1, 2, 3, 4, 5], 2)).toEqual([
      null,
      1.5,
      2.5,
      3.5,
      4.5,
    ]);
  });

  it("matches the standard seed and recursion", () => {
    const result = emaValues([1, 2, 3, 4, 5], 3);
    expect(result[0]).toBeNull();
    expect(result[1]).toBeNull();
    expect(result[2]).toBeCloseTo(2, 10);
    expect(result[3]).toBeCloseTo(3, 10);
    expect(result[4]).toBeCloseTo(4, 10);
  });
});

describe("bollingerValues", () => {
  it("collapses to the mean when values are flat", () => {
    const result = bollingerValues([5, 5, 5, 5], 3, 2);
    expect(result.middle).toEqual([null, null, 5, 5]);
    expect(result.upper).toEqual([null, null, 5, 5]);
    expect(result.lower).toEqual([null, null, 5, 5]);
  });

  it("places bands at the requested standard deviations", () => {
    const result = bollingerValues([1, 2, 3], 3, 2);
    const spread = 2 * Math.sqrt(2 / 3);
    expect(result.middle[2]).toBeCloseTo(2, 10);
    expect(result.upper[2]).toBeCloseTo(2 + spread, 10);
    expect(result.lower[2]).toBeCloseTo(2 - spread, 10);
  });
});

describe("rsiValues", () => {
  it("is 100 for uninterrupted gains", () => {
    const closes = Array.from({ length: 16 }, (_, index) => index + 1);
    const result = rsiValues(closes, 14);
    expect(result[13]).toBeNull();
    expect(result[14]).toBe(100);
    expect(result[15]).toBe(100);
  });

  it("is 0 for uninterrupted losses", () => {
    const closes = Array.from({ length: 16 }, (_, index) => 20 - index);
    const result = rsiValues(closes, 14);
    expect(result[14]).toBe(0);
    expect(result[15]).toBe(0);
  });

  it("is 50 for a flat market", () => {
    const closes = new Array(16).fill(8);
    const result = rsiValues(closes, 14);
    expect(result[14]).toBe(50);
    expect(result[15]).toBe(50);
  });

  it("stays inside 0..100 for mixed changes", () => {
    const closes = [10, 11, 10.5, 12, 11.2, 11.8, 12.4, 11.9, 12.8, 13.1, 12.6, 13.4, 12.9, 13.8, 14.1, 13.7];
    const result = rsiValues(closes, 5);
    const values = result.filter((value): value is number => value !== null);
    expect(values.length).toBe(closes.length - 5);
    for (const value of values) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(100);
    }
  });
});

describe("macdValues", () => {
  it("aligns MACD, signal and histogram points", () => {
    const result = macdValues([1, 2, 3, 4, 5], 2, 3, 2);
    expect(result.macd).toEqual([null, null, 0.5, 0.5, 0.5]);
    expect(result.signal).toEqual([null, null, null, 0.5, 0.5]);
    expect(result.histogram).toEqual([null, null, null, 0, 0]);
  });
});

describe("atrValues", () => {
  it("averages true ranges with Wilder smoothing", () => {
    const candles: Candle[] = [
      { time: 1, open: 10, high: 11, low: 9, close: 10 },
      { time: 2, open: 10, high: 11, low: 9, close: 10 },
      { time: 3, open: 10, high: 11, low: 9, close: 10 },
      { time: 4, open: 10, high: 13, low: 9, close: 10 },
    ];
    const result = atrValues(candles, 3);
    expect(result[0]).toBeNull();
    expect(result[1]).toBeNull();
    expect(result[2]).toBe(2);
    expect(result[3]).toBeCloseTo((2 * 2 + 4) / 3, 10);
  });

  it("accounts for gaps using the previous close", () => {
    const candles: Candle[] = [
      { time: 1, open: 10, high: 10, low: 10, close: 10 },
      { time: 2, open: 15, high: 15, low: 15, close: 15 },
    ];
    const result = atrValues(candles, 1);
    expect(result[0]).toBe(0);
    expect(result[1]).toBe(5);
  });
});

describe("stochasticValues", () => {
  it("is 100 when closing at the top of the range and 50 when flat", () => {
    const flat: Candle[] = Array.from({ length: 18 }, (_, index) => ({
      time: index,
      open: 10,
      high: 10,
      low: 10,
      close: 10,
    }));
    const flatResult = stochasticValues(flat, 14, 3, 1);
    expect(flatResult.k[13]).toBe(50);
    expect(flatResult.d[15]).toBe(50);

    const rising: Candle[] = Array.from({ length: 18 }, (_, index) => {
      const close = index + 1;
      return {
        time: index,
        open: close,
        high: close,
        low: close - 1,
        close,
      };
    });
    const risingResult = stochasticValues(rising, 14, 3, 3);
    expect(risingResult.k[15]).toBe(100);
  });
});

describe("indicator configuration", () => {
  it("clamps and normalizes stored preferences", () => {
    const definition = getIndicatorDefinition("sma");
    expect(definition).toBeDefined();
    const period = definition!.params[0];

    expect(clampIndicatorParam(period, 1)).toBe(2);
    expect(clampIndicatorParam(period, 250)).toBe(100);
    expect(clampIndicatorParam(period, 14.4)).toBe(14);

    const stdDefinition = getIndicatorDefinition("bollinger")!;
    const stdSpec = stdDefinition.params[1];
    expect(clampIndicatorParam(stdSpec, 2.26)).toBe(2.3);
  });

  it("drops invalid entries and repairs missing params", () => {
    const prefs = normalizeIndicatorPrefs({
      sma: { period: "500" },
      rsi: { period: "nope" },
      unknown: { period: 10 },
      bollinger: "invalid",
    });
    expect(prefs).toEqual({
      sma: { period: 100 },
      rsi: { period: 14 },
    });
  });

  it("enables, edits and disables indicators with defaults intact", () => {
    let prefs = withIndicatorEnabled({}, "rsi", true);
    expect(prefs.rsi).toEqual({ period: 14 });
    prefs = withIndicatorParam(prefs, "rsi", "period", 21);
    expect(prefs.rsi).toEqual({ period: 21 });
    prefs = withIndicatorEnabled(prefs, "rsi", false);
    expect(prefs.rsi).toBeUndefined();
    expect(buildIndicatorConfigs(prefs)).toEqual([]);
  });
});

describe("computeIndicators", () => {
  it("builds overlay and pane plots with metadata", () => {
    const candles = candlesFromCloses(
      Array.from({ length: 110 }, (_, index) => 100 + Math.sin(index / 4) + index * 0.05),
    );
    const configs = buildIndicatorConfigs({
      sma: { period: 20 },
      bollinger: { period: 20, stdDev: 2 },
      rsi: { period: 14 },
      macd: { fast: 12, slow: 26, signal: 9 },
      stochastic: { k: 14, d: 3, smooth: 3 },
    });
    const indicators = computeIndicators(candles, configs);
    expect(indicators.map((indicator) => indicator.id)).toEqual([
      "sma",
      "bollinger",
      "rsi",
      "macd",
      "stochastic",
    ]);
    for (const indicator of indicators) {
      expect(indicator.title.length).toBeGreaterThan(0);
      for (const plot of indicator.plots) {
        expect(plot.points.length).toBeGreaterThan(0);
        expect(plot.points[plot.points.length - 1].time).toBe(
          candles[candles.length - 1].time,
        );
      }
    }
    const rsi = indicators.find((indicator) => indicator.id === "rsi")!;
    expect(rsi.placement).toBe("pane");
    expect(rsi.levels).toEqual([{ value: 30 }, { value: 70 }]);
    expect(rsi.fixedRange).toEqual({ min: 0, max: 100 });
  });
});
