import type { Quote } from "@/lib/services/types";
import type {
  CloseReason,
  PendingOrder,
  PendingOrderType,
  TradeSide,
} from "./types";

export const PENDING_ORDER_TYPES: {
  value: PendingOrderType;
  label: string;
  side: TradeSide;
}[] = [
  { value: "buy_limit", label: "Buy Limit", side: "buy" },
  { value: "sell_limit", label: "Sell Limit", side: "sell" },
  { value: "buy_stop", label: "Buy Stop", side: "buy" },
  { value: "sell_stop", label: "Sell Stop", side: "sell" },
  { value: "buy_stop_limit", label: "Buy Stop Limit", side: "buy" },
  { value: "sell_stop_limit", label: "Sell Stop Limit", side: "sell" },
];

export function pendingOrderSide(type: PendingOrderType): TradeSide {
  return type.startsWith("buy") ? "buy" : "sell";
}

export function pendingOrderLabel(type: PendingOrderType): string {
  return PENDING_ORDER_TYPES.find((item) => item.value === type)?.label ?? type;
}

export function isStopLimitType(type: PendingOrderType): boolean {
  return type === "buy_stop_limit" || type === "sell_stop_limit";
}

export function isLimitType(type: PendingOrderType): boolean {
  return type === "buy_limit" || type === "sell_limit";
}

/** True once the trigger condition for the order is met. */
export function pendingOrderTriggered(
  order: PendingOrder,
  quote: Quote,
): boolean {
  switch (order.type) {
    case "buy_limit":
      return quote.ask <= order.triggerPrice;
    case "sell_limit":
      return quote.bid >= order.triggerPrice;
    case "buy_stop":
    case "buy_stop_limit":
      return quote.ask >= order.triggerPrice;
    case "sell_stop":
    case "sell_stop_limit":
      return quote.bid <= order.triggerPrice;
  }
}

export function pendingOrderFillPrice(
  order: PendingOrder,
  quote: Quote,
): number {
  const side = pendingOrderSide(order.type);
  if (side === "buy") {
    return isLimitType(order.type)
      ? Math.min(quote.ask, order.triggerPrice)
      : quote.ask;
  }
  return isLimitType(order.type)
    ? Math.max(quote.bid, order.triggerPrice)
    : quote.bid;
}

/**
 * Validates the trigger/limit levels against the current market. Returns an
 * error message, or null when the order is valid.
 */
export function validatePendingOrder(
  type: PendingOrderType,
  triggerPrice: number,
  limitPrice: number | null,
  quote: Quote,
): string | null {
  if (!Number.isFinite(triggerPrice) || triggerPrice <= 0) {
    return "Enter a trigger price greater than 0.";
  }
  switch (type) {
    case "buy_limit":
      return triggerPrice >= quote.ask
        ? "Buy limit must be placed below the current ask."
        : null;
    case "sell_limit":
      return triggerPrice <= quote.bid
        ? "Sell limit must be placed above the current bid."
        : null;
    case "buy_stop":
      return triggerPrice <= quote.ask
        ? "Buy stop must be placed above the current ask."
        : null;
    case "sell_stop":
      return triggerPrice >= quote.bid
        ? "Sell stop must be placed below the current bid."
        : null;
    case "buy_stop_limit":
      if (triggerPrice <= quote.ask) {
        return "Buy stop must be placed above the current ask.";
      }
      if (limitPrice === null || !Number.isFinite(limitPrice) || limitPrice <= 0) {
        return "Enter a limit price greater than 0.";
      }
      return limitPrice > triggerPrice
        ? "Limit price must be at or below the stop price."
        : null;
    case "sell_stop_limit":
      if (triggerPrice >= quote.bid) {
        return "Sell stop must be placed below the current bid.";
      }
      if (limitPrice === null || !Number.isFinite(limitPrice) || limitPrice <= 0) {
        return "Enter a limit price greater than 0.";
      }
      return limitPrice < triggerPrice
        ? "Limit price must be at or above the stop price."
        : null;
  }
}

/**
 * Checks stop-loss / take-profit levels against the current price. Stops must
 * sit on the loss side and targets on the profit side, as in MT5.
 */
export function validateProtection(
  side: TradeSide,
  currentPrice: number,
  stopLoss: number | null,
  takeProfit: number | null,
): string | null {
  if (stopLoss !== null) {
    if (!Number.isFinite(stopLoss) || stopLoss <= 0) {
      return "Enter a stop loss greater than 0.";
    }
    if (side === "buy" && stopLoss >= currentPrice) {
      return "Stop loss must be below the current price for a buy.";
    }
    if (side === "sell" && stopLoss <= currentPrice) {
      return "Stop loss must be above the current price for a sell.";
    }
  }
  if (takeProfit !== null) {
    if (!Number.isFinite(takeProfit) || takeProfit <= 0) {
      return "Enter a take profit greater than 0.";
    }
    if (side === "buy" && takeProfit <= currentPrice) {
      return "Take profit must be above the current price for a buy.";
    }
    if (side === "sell" && takeProfit >= currentPrice) {
      return "Take profit must be below the current price for a sell.";
    }
  }
  return null;
}

/**
 * Returns the protection that fired for a position, if any. Stop loss wins
 * when a gap crosses both levels.
 */
export function protectionHit(
  side: TradeSide,
  stopLoss: number | undefined,
  takeProfit: number | undefined,
  quote: Quote,
): { reason: CloseReason; price: number } | null {
  if (side === "buy") {
    if (stopLoss !== undefined && quote.bid <= stopLoss) {
      return { reason: "stop_loss", price: quote.bid };
    }
    if (takeProfit !== undefined && quote.bid >= takeProfit) {
      return { reason: "take_profit", price: quote.bid };
    }
    return null;
  }
  if (stopLoss !== undefined && quote.ask >= stopLoss) {
    return { reason: "stop_loss", price: quote.ask };
  }
  if (takeProfit !== undefined && quote.ask <= takeProfit) {
    return { reason: "take_profit", price: quote.ask };
  }
  return null;
}
