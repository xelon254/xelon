import type { Instrument } from "@/lib/mock/markets";
import type { Quotes } from "@/lib/services/types";
import type { Position, TradeSide } from "./types";

const USD_CONVERSION: Record<string, { symbol: string; invert: boolean }> = {
  JPY: { symbol: "USDJPY", invert: true },
  GBP: { symbol: "GBPUSD", invert: false },
  EUR: { symbol: "EURUSD", invert: false },
  AUD: { symbol: "AUDUSD", invert: false },
  NZD: { symbol: "NZDUSD", invert: false },
  CAD: { symbol: "USDCAD", invert: true },
  CHF: { symbol: "USDCHF", invert: true },
};

/**
 * USD value of one unit of the instrument's quote currency. Balances are in
 * USD, so P/L, margin, and pip value on pairs quoted in another currency
 * (USDJPY, EURGBP, GBPJPY, …) must be converted.
 */
export function quoteToUsd(instrument: Instrument, quotes: Quotes): number {
  if (instrument.category === "Crypto" || instrument.category === "Synthetics") {
    return 1;
  }
  const quote = instrument.symbol.slice(3);
  if (quote === "USD") {
    return 1;
  }
  const conversion = USD_CONVERSION[quote];
  const rate = conversion ? quotes[conversion.symbol]?.bid : undefined;
  if (!conversion || !rate || rate <= 0) {
    return 1;
  }
  return conversion.invert ? 1 / rate : rate;
}

export function spreadPips(instrument: Instrument, spread: number): number {
  return spread / instrument.pipSize;
}

export function pipValuePerLot(instrument: Instrument): number {
  return instrument.contractSize * instrument.pipSize;
}

export function marginRequired(
  instrument: Instrument,
  lots: number,
  price: number,
  leverage: number,
  quotes: Quotes,
): number {
  return (
    (lots * instrument.contractSize * price * quoteToUsd(instrument, quotes)) /
    leverage
  );
}

export function positionPnl(
  position: Position,
  currentPrice: number,
  contractSize: number,
  usdRate: number,
): number {
  const direction = position.side === "buy" ? 1 : -1;
  return (
    (currentPrice - position.openPrice) *
    direction *
    position.lots *
    contractSize *
    usdRate
  );
}

/** Realized P/L in USD for a closing price, using the position's instrument size. */
export function realizedPnl(
  side: TradeSide,
  lots: number,
  openPrice: number,
  closePrice: number,
  contractSize: number,
  usdRate: number,
): number {
  const direction = side === "buy" ? 1 : -1;
  return (closePrice - openPrice) * direction * lots * contractSize * usdRate;
}

export function formatPips(value: number): string {
  return `${value.toFixed(1)} pips`;
}
