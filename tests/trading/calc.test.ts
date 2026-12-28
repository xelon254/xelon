import { describe, expect, it } from "vitest";

import {
  pipDistanceForSide,
  starterProtectionPrice,
} from "../../lib/trading/calc";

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
