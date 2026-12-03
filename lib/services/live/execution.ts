import {
  cancelLivePendingOrder,
  closeLivePosition,
  modifyLivePendingOrder,
  placeLiveOrder,
  placeLivePendingOrder,
  setLiveProtection,
  type LiveTradeFailure,
} from "@/app/actions/trading";
import type {
  CancelPendingOrderResult,
  ClosePositionResult,
  ExecutionService,
  ModifyPendingOrderRequest,
  ModifyPositionRequest,
  PendingOrderResult,
  PlaceOrderRequest,
  PlaceOrderResult,
  PlacePendingOrderRequest,
  PositionResult,
} from "@/lib/services/types";
import type { AccountService } from "@/lib/services/types";
import type { ClosedPosition, PendingOrder, Position } from "@/lib/trading/types";

function toFailure(result: LiveTradeFailure) {
  return { ok: false as const, reason: result.reason, message: result.message };
}

/**
 * Live routing. Every mutation is a server action that runs the price, margin
 * and settlement checks inside Supabase; the account snapshot is reloaded
 * afterwards so the UI shows confirmed state.
 */
export function createLiveExecutionService(
  account: AccountService,
): ExecutionService {
  async function refresh(): Promise<void> {
    await account.refresh();
  }

  return {
    mode: "live",

    async placeOrder({
      symbol,
      side,
      lots,
      stopLoss,
      takeProfit,
      leverage,
    }: PlaceOrderRequest): Promise<PlaceOrderResult> {
      const result = await placeLiveOrder({
        symbol,
        side,
        lots,
        stopLoss,
        takeProfit,
        leverage,
      });
      if (!result.ok) {
        return toFailure(result);
      }

      await refresh();
      const inserted = account
        .getSnapshot()
        .positions.find((position) => position.id === result.id);
      const position: Position = inserted ?? {
        id: result.id,
        symbol,
        side,
        lots,
        openPrice: result.openPrice,
        openedAt: Date.now(),
        stopLoss,
        takeProfit,
      };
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
      leverage,
    }: PlacePendingOrderRequest): Promise<PendingOrderResult> {
      const result = await placeLivePendingOrder({
        symbol,
        type,
        lots,
        triggerPrice,
        limitPrice,
        stopLoss,
        takeProfit,
        leverage,
      });
      if (!result.ok) {
        return toFailure(result);
      }

      await refresh();
      const inserted = account
        .getSnapshot()
        .pendingOrders.find((order) => order.id === result.id);
      const order: PendingOrder = inserted ?? {
        id: result.id,
        symbol,
        type,
        lots,
        triggerPrice,
        limitPrice,
        stopLoss,
        takeProfit,
        createdAt: Date.now(),
      };
      return { ok: true, order };
    },

    async modifyPosition(
      id: string,
      request: ModifyPositionRequest,
    ): Promise<PositionResult> {
      const current = account
        .getSnapshot()
        .positions.find((position) => position.id === id);
      if (!current) {
        return { ok: false, reason: "POSITION_NOT_FOUND" };
      }

      const stopLoss =
        request.stopLoss === undefined
          ? current.stopLoss ?? null
          : request.stopLoss;
      const takeProfit =
        request.takeProfit === undefined
          ? current.takeProfit ?? null
          : request.takeProfit;

      const result = await setLiveProtection(id, stopLoss, takeProfit);
      if (!result.ok) {
        return toFailure(result);
      }

      await refresh();
      const updated = account
        .getSnapshot()
        .positions.find((position) => position.id === id);
      return {
        ok: true,
        position: updated ?? {
          ...current,
          stopLoss: stopLoss ?? undefined,
          takeProfit: takeProfit ?? undefined,
        },
      };
    },

    async modifyPendingOrder(
      id: string,
      request: ModifyPendingOrderRequest,
    ): Promise<PendingOrderResult> {
      const current = account
        .getSnapshot()
        .pendingOrders.find((order) => order.id === id);
      if (!current) {
        return { ok: false, reason: "PENDING_ORDER_NOT_FOUND" };
      }

      const triggerPrice = request.triggerPrice ?? current.triggerPrice;
      const limitPrice =
        request.limitPrice === undefined
          ? current.limitPrice
          : request.limitPrice ?? undefined;
      const stopLoss =
        request.stopLoss === undefined
          ? current.stopLoss
          : request.stopLoss ?? undefined;
      const takeProfit =
        request.takeProfit === undefined
          ? current.takeProfit
          : request.takeProfit ?? undefined;

      const result = await modifyLivePendingOrder(id, {
        triggerPrice,
        limitPrice: limitPrice ?? null,
        stopLoss: stopLoss ?? null,
        takeProfit: takeProfit ?? null,
      });
      if (!result.ok) {
        return toFailure(result);
      }

      await refresh();
      const updated = account
        .getSnapshot()
        .pendingOrders.find((order) => order.id === id);
      return {
        ok: true,
        order: updated ?? {
          ...current,
          triggerPrice,
          limitPrice,
          stopLoss,
          takeProfit,
        },
      };
    },

    async cancelPendingOrder(id: string): Promise<CancelPendingOrderResult> {
      const result = await cancelLivePendingOrder(id);
      if (!result.ok) {
        return toFailure(result);
      }
      await refresh();
      return { ok: true };
    },

    async closePosition(id: string): Promise<ClosePositionResult> {
      const current = account
        .getSnapshot()
        .positions.find((position) => position.id === id);

      const result = await closeLivePosition(id);
      if (!result.ok) {
        return toFailure(result);
      }

      await refresh();
      const closed: ClosedPosition = {
        id,
        symbol: current?.symbol ?? "",
        side: current?.side ?? "buy",
        lots: current?.lots ?? 0,
        openPrice: current?.openPrice ?? result.closePrice,
        openedAt: current?.openedAt ?? Date.now(),
        closePrice: result.closePrice,
        closedAt: Date.now(),
        realizedPnl: result.realizedPnl,
        reason: "manual",
      };
      return {
        ok: true,
        position: closed,
        realizedPnl: result.realizedPnl,
      };
    },
  };
}
