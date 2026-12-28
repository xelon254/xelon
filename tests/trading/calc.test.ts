import { describe, expect, it } from "vitest";

import {
  floatingPnlTotal,
  pipDistanceForSide,
  starterProtectionPrice,
} from "../../lib/trading/calc";
import type { Quotes } from "../../lib/services/types";
import type { Position } from "../../lib/trading/types";

describe("pipDistanceForSide", () => {
  it("signs pips in the trade's direction", () => {
    expect(pipDistanceForSide("buy", 1.1, 1.105, 0.0001)).toBeCloseTo(50);
    expect(pipDistanceForSide("buy", 1.1, 1.095, 0.0001)).toBeCloseTo(-50);
    expect(pipDistanceForSide("sell", 1.1, 1.095, 0.0001)).toBeCloseTo(50);
    expect(pipDistanceForSide("sell", 1.1, 1.105, 0.0001)).toBeCloseTo(-50);
  });

  it("returns zero for an invalid pip size", () => {
    expect(pipDistanceForSide("buy", 1.1, 1.105, 0)).toBe(0);
  });
});

describe("starterProtectionPrice", () => {
  it("places a new buy take profit and stop loss 20 pips from entry", () => {
    const position = { side: "buy" as const, openPrice: 1.1 };
    expect(
      starterProtectionPrice(position, "takeProfit", 0.0001, 5),
    ).toBeCloseTo(1.102, 5);
    expect(
      starterProtectionPrice(position, "stopLoss", 0.0001, 5),
    ).toBeCloseTo(1.098, 5);
  });

  it("places a new sell take profit and stop loss 20 pips from entry", () => {
    const position = { side: "sell" as const, openPrice: 1.1 };
    expect(
      starterProtectionPrice(position, "takeProfit", 0.0001, 5),
    ).toBeCloseTo(1.098, 5);
    expect(
      starterProtectionPrice(position, "stopLoss", 0.0001, 5),
    ).toBeCloseTo(1.102, 5);
  });

  it("rounds the starter level to the instrument precision", () => {
    const position = { side: "buy" as const, openPrice: 151.234 };
    expect(
      starterProtectionPrice(position, "takeProfit", 0.01, 3),
    ).toBeCloseTo(151.434, 3);
  });

  it("keeps an existing level when modifying", () => {
    const position = { side: "buy" as const, openPrice: 1.1 };
    expect(
      starterProtectionPrice(position, "takeProfit", 0.0001, 5, 1.12345),
    ).toBe(1.12345);
  });
});

describe("floatingPnlTotal", () => {
  const quote = (symbol: string, bid: number, ask: number) => ({
    symbol,
    bid,
    ask,
    spread: ask - bid,
    changePct: 0,
    precision: 5,
  });
  const quotes: Quotes = {
    EURUSD: quote("EURUSD", 1.105, 1.1052),
    USDJPY: quote("USDJPY", 151, 151.02),
  };
  const position = (overrides: Partial<Position>): Position => ({
    id: "p",
    symbol: "EURUSD",
    side: "buy",
    lots: 0.1,
    openPrice: 1.1,
    openedAt: 0,
    ...overrides,
  });

  it("sums floating profit and loss across positions", () => {
    const positions = [
      position({ id: "buy", openPrice: 1.1 }),
      position({ id: "sell", side: "sell", openPrice: 1.105 }),
    ];
    expect(floatingPnlTotal(positions, quotes)).toBeCloseTo(48);
  });

  it("converts quote currency profit to USD", () => {
    const total = floatingPnlTotal(
      [position({ symbol: "USDJPY", lots: 0.01, openPrice: 150 })],
      quotes,
    );
    expect(total).toBeCloseTo(100000 * 0.01 * 1 / 151);
  });

  it("skips positions without a quote", () => {
    expect(
      floatingPnlTotal([position({ symbol: "MISSING" })], quotes),
    ).toBe(0);
  });
});
