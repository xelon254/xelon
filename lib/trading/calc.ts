import type { Instrument } from "../mock/markets";
import { getInstrument } from "../mock/markets";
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
  if (!Number.isFinite(leverage) || leverage <= 0) {
    return 0;
  }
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

/** Sum of floating P/L across all open positions in USD. */
export function floatingPnlTotal(
  positions: readonly Position[],
  quotes: Quotes,
): number {
  return positions.reduce((total, position) => {
    const quote = quotes[position.symbol];
    if (!quote) {
      return total;
    }
    const instrument = getInstrument(position.symbol);
    const price = position.side === "buy" ? quote.bid : quote.ask;
    return (
      total +
      positionPnl(
        position,
        price,
        instrument.contractSize,
        quoteToUsd(instrument, quotes),
      )
    );
  }, 0);
}

/** Signed pip move in the trade's direction (positive when in profit). */
export function pipDistanceForSide(
  side: TradeSide,
  openPrice: number,
  targetPrice: number,
  pipSize: number,
): number {
  if (!Number.isFinite(pipSize) || pipSize <= 0) {
    return 0;
  }
  const direction = side === "buy" ? 1 : -1;
  return ((targetPrice - openPrice) * direction) / pipSize;
}

/** Starter level about 20 pips from entry, or the existing level when editing. */
export function starterProtectionPrice(
  position: Pick<Position, "side" | "openPrice">,
  field: "stopLoss" | "takeProfit",
  pipSize: number,
  precision: number,
  existingPrice?: number,
): number {
  if (
    existingPrice !== undefined &&
    Number.isFinite(existingPrice) &&
    existingPrice > 0
  ) {
    return existingPrice;
  }
  const favorable = field === "takeProfit";
  const direction = (position.side === "buy") === favorable ? 1 : -1;
  const raw = position.openPrice + direction * 20 * pipSize;
  const digits = Math.min(8, Math.max(0, Math.round(precision)));
  const factor = Math.pow(10, digits);
  return Math.max(Math.round(raw * factor) / factor, 1 / factor);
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
