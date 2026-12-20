import { toast } from "sonner";

import { getInstrument } from "@/lib/mock/markets";
import { quoteToUsd, realizedPnl } from "@/lib/trading/calc";
import {
  pendingOrderFillPrice,
  pendingOrderLabel,
  pendingOrderSide,
  pendingOrderTriggered,
  protectionHit,
  validatePendingOrder,
  validateProtection,
} from "@/lib/trading/orders";
import type {
  PendingOrder,
  Position,
  TradeSide,
} from "@/lib/trading/types";
import type {
  CancelPendingOrderResult,
  ClosePositionResult,
  ExecutionService,
  MarketDataService,
  ModifyPendingOrderRequest,
  ModifyPositionRequest,
  PendingOrderResult,
  PlaceOrderRequest,
  PlaceOrderResult,
  PlacePendingOrderRequest,
  PositionResult,
  Quotes,
} from "@/lib/services/types";
import type { DemoAccountService } from "@/lib/services/demo/account";
import { formatPrice } from "@/lib/utils";

const PENDING_OPEN_MS = 400;

function makeId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function failure(message: string) {
  return { ok: false as const, reason: "INVALID_PRICE" as const, message };
}

export function createDemoExecutionService(
  account: DemoAccountService,
  marketData: MarketDataService,
): ExecutionService {
  function openPosition(
    symbol: string,
    side: TradeSide,
    lots: number,
    price: number,
    protection: { stopLoss?: number; takeProfit?: number },
  ): Position {
    const now = Date.now();
    const position: Position = {
      id: makeId(),
      symbol,
      side,
      lots,
      openPrice: price,
      openedAt: now,
      stopLoss: protection.stopLoss,
      takeProfit: protection.takeProfit,
      pendingUntil: now + PENDING_OPEN_MS,
    };
    account.addPosition(position);
    return position;
  }

  function processTick(quotes: Quotes): void {
    const snapshot = account.getSnapshot();

    for (const order of snapshot.pendingOrders) {
      const quote = quotes[order.symbol];
      if (!quote || !pendingOrderTriggered(order, quote)) {
        continue;
      }

      const side = pendingOrderSide(order.type);

      if (order.limitPrice !== undefined) {
        const limit = order.limitPrice;
        const marketable =
          side === "buy" ? quote.ask <= limit : quote.bid >= limit;
        if (!marketable) {
          const convertedType = side === "buy" ? "buy_limit" : "sell_limit";
          account.updatePendingOrderRecord(order.id, {
            type: convertedType,
            triggerPrice: limit,
            limitPrice: undefined,
          });
          toast.info(`${pendingOrderLabel(order.type)} triggered`, {
            description: `Converted to a ${pendingOrderLabel(convertedType)} at ${formatPrice(limit, quote.precision)}.`,
          });
          continue;
        }
        account.removePendingOrder(order.id);
        openPosition(order.symbol, side, order.lots, side === "buy" ? quote.ask : quote.bid, order);
        toast.success(`Pending order filled`, {
          description: `${pendingOrderLabel(order.type)} · ${order.lots.toFixed(2)} ${order.symbol}`,
        });
        continue;
      }

      account.removePendingOrder(order.id);
      openPosition(
        order.symbol,
        side,
        order.lots,
        pendingOrderFillPrice(order, quote),
        order,
      );
      toast.success(`Pending order filled`, {
        description: `${pendingOrderLabel(order.type)} · ${order.lots.toFixed(2)} ${order.symbol}`,
      });
    }

    for (const position of account.getSnapshot().positions) {
      if (position.pendingUntil && position.pendingUntil > Date.now()) {
        continue;
      }
      if (position.stopLoss === undefined && position.takeProfit === undefined) {
        continue;
      }
      const quote = quotes[position.symbol];
      if (!quote) {
        continue;
      }
      const hit = protectionHit(
        position.side,
        position.stopLoss,
        position.takeProfit,
        quote,
      );
      if (!hit) {
        continue;
      }
      const instrument = getInstrument(position.symbol);
      account.closePositionRecord(
        position,
        hit.price,
        realizedPnl(
          position.side,
          position.lots,
          position.openPrice,
          hit.price,
          instrument.contractSize,
          quoteToUsd(instrument, quotes),
        ),
        hit.reason,
      );
      toast.success(
        hit.reason === "take_profit" ? "Take profit hit" : "Stop loss hit",
        {
          description: `${position.symbol} · ${position.lots.toFixed(2)} lots closed at ${formatPrice(hit.price, instrument.precision)}`,
        },
      );
    }
  }

  if (typeof window !== "undefined") {
    marketData.subscribeQuotes(processTick);
  }

  return {
    mode: "demo",

    async placeOrder({
      symbol,
      side,
      lots,
      price,
      stopLoss,
      takeProfit,
    }: PlaceOrderRequest): Promise<PlaceOrderResult> {
      const protectionError = validateProtection(
        side,
        price,
        stopLoss ?? null,
        takeProfit ?? null,
      );
      if (protectionError) {
        return failure(protectionError);
      }
      const position = openPosition(symbol, side, lots, price, {
        stopLoss,
        takeProfit,
      });
      return { ok: true, position };
    },

    async placePendingOrder({
      symbol,
      type,
      lots,
      triggerPrice,
      limitPrice,
      stopLoss,
      takeProfit,
    }: PlacePendingOrderRequest): Promise<PendingOrderResult> {
      const quote = marketData.getQuotes()[symbol];
      if (!quote) {
        return failure("Market data is not available for this instrument.");
      }
      const priceError = validatePendingOrder(
        type,
        triggerPrice,
        limitPrice ?? null,
        quote,
      );
      if (priceError) {
        return failure(priceError);
      }
      const side = pendingOrderSide(type);
      const entryPrice = limitPrice ?? triggerPrice;
      const protectionError = validateProtection(
        side,
        entryPrice,
        stopLoss ?? null,
        takeProfit ?? null,
      );
      if (protectionError) {
        return failure(protectionError);
      }
      const order: PendingOrder = {
        id: makeId(),
        symbol,
        type,
        lots,
        triggerPrice,
        limitPrice,
        stopLoss,
        takeProfit,
        createdAt: Date.now(),
      };
      account.addPendingOrder(order);
      return { ok: true, order };
    },

    async modifyPosition(
      id: string,
      request: ModifyPositionRequest,
    ): Promise<PositionResult> {
      const position = account
        .getSnapshot()
        .positions.find((item) => item.id === id);
      if (!position) {
        return { ok: false, reason: "POSITION_NOT_FOUND" };
      }
      const quote = marketData.getQuotes()[position.symbol];
      const reference = quote
        ? position.side === "buy"
          ? quote.bid
          : quote.ask
        : position.openPrice;

      const stopLoss =
        request.stopLoss === undefined
          ? position.stopLoss
          : request.stopLoss ?? undefined;
      const takeProfit =
        request.takeProfit === undefined
          ? position.takeProfit
          : request.takeProfit ?? undefined;

      const error = validateProtection(
        position.side,
        reference,
        stopLoss ?? null,
        takeProfit ?? null,
      );
      if (error) {
        return failure(error);
      }
      const next = account.updatePositionRecord(id, {
        stopLoss,
        takeProfit,
      });
      return next
        ? { ok: true, position: next }
        : { ok: false, reason: "POSITION_NOT_FOUND" };
    },

    async modifyPendingOrder(
      id: string,
      request: ModifyPendingOrderRequest,
    ): Promise<PendingOrderResult> {
      const order = account
        .getSnapshot()
        .pendingOrders.find((item) => item.id === id);
      if (!order) {
        return { ok: false, reason: "PENDING_ORDER_NOT_FOUND" };
      }
      const quote = marketData.getQuotes()[order.symbol];
      if (!quote) {
        return failure("Market data is not available for this instrument.");
      }

      const triggerPrice = request.triggerPrice ?? order.triggerPrice;
      const limitPrice =
        request.limitPrice === undefined
          ? order.limitPrice
          : request.limitPrice ?? undefined;

      const priceError = validatePendingOrder(
        order.type,
        triggerPrice,
        limitPrice ?? null,
        quote,
      );
      if (priceError) {
        return failure(priceError);
      }

      const stopLoss =
        request.stopLoss === undefined
          ? order.stopLoss
          : request.stopLoss ?? undefined;
      const takeProfit =
        request.takeProfit === undefined
          ? order.takeProfit
          : request.takeProfit ?? undefined;
      const side = pendingOrderSide(order.type);
      const entryPrice = limitPrice ?? triggerPrice;
      const protectionError = validateProtection(
        side,
        entryPrice,
        stopLoss ?? null,
        takeProfit ?? null,
      );
      if (protectionError) {
        return failure(protectionError);
      }

      const next = account.updatePendingOrderRecord(id, {
        triggerPrice,
        limitPrice,
        stopLoss,
        takeProfit,
      });
      return next
        ? { ok: true, order: next }
        : { ok: false, reason: "PENDING_ORDER_NOT_FOUND" };
    },

    async cancelPendingOrder(id: string): Promise<CancelPendingOrderResult> {
      const exists = account
        .getSnapshot()
        .pendingOrders.some((item) => item.id === id);
      if (!exists) {
        return { ok: false, reason: "PENDING_ORDER_NOT_FOUND" };
      }
      account.removePendingOrder(id);
      return { ok: true };
    },

    async closePosition(
      id: string,
      price: number,
      reason = "manual",
    ): Promise<ClosePositionResult> {
      const position = account
        .getSnapshot()
        .positions.find((item) => item.id === id);
      if (!position) {
        return { ok: false, reason: "POSITION_NOT_FOUND" };
      }

      const instrument = getInstrument(position.symbol);
      const pnl = realizedPnl(
        position.side,
        position.lots,
        position.openPrice,
        price,
        instrument.contractSize,
        quoteToUsd(instrument, marketData.getQuotes()),
      );
      const closed = account.closePositionRecord(
        position,
        price,
        pnl,
        reason,
      );
      return { ok: true, position: closed, realizedPnl: pnl };
    },
  };
}
