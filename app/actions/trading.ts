"use server";

import { createClient } from "@/lib/supabase/server";
import type { PendingOrderType, TradeSide } from "@/lib/trading/types";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const PENDING_TYPES: PendingOrderType[] = [
  "buy_limit",
  "sell_limit",
  "buy_stop",
  "sell_stop",
  "buy_stop_limit",
  "sell_stop_limit",
];

export type LiveTradeFailure = {
  ok: false;
  reason:
    | "INSUFFICIENT_MARGIN"
    | "INVALID_PRICE"
    | "VERIFICATION_REQUIRED"
    | "SERVER_ERROR";
  message: string;
};

function failure(message: string): LiveTradeFailure {
  return {
    ok: false,
    reason: /verification required/i.test(message)
      ? "VERIFICATION_REQUIRED"
      : /insufficient free margin/i.test(message)
        ? "INSUFFICIENT_MARGIN"
        : /must be|greater than|invalid|unknown|unavailable|sign in/i.test(message)
          ? "INVALID_PRICE"
          : "SERVER_ERROR",
    message,
  };
}

function rpcError(error: { message: string } | null): LiveTradeFailure | null {
  return error ? failure(error.message || "The order could not be processed.") : null;
}

function validLots(value: number): boolean {
  return Number.isFinite(value) && value > 0 && value <= 1000;
}

function validLeverage(value: number | undefined): number {
  if (value === undefined) {
    return 100;
  }
  return Number.isFinite(value) && value >= 1 && value <= 2000 ? value : 100;
}

export type PlaceLiveOrderResult =
  | { ok: true; id: string; openPrice: number }
  | LiveTradeFailure;

export async function placeLiveOrder(input: {
  symbol: string;
  side: TradeSide;
  lots: number;
  stopLoss?: number;
  takeProfit?: number;
  leverage?: number;
}): Promise<PlaceLiveOrderResult> {
  if (!validLots(input.lots)) {
    return { ok: false, reason: "INVALID_PRICE", message: "Enter a lot size greater than 0." };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("open_live_position", {
    p_symbol: input.symbol,
    p_side: input.side,
    p_lots: input.lots,
    p_stop_loss: input.stopLoss ?? null,
    p_take_profit: input.takeProfit ?? null,
    p_leverage: validLeverage(input.leverage),
  });

  const failed = rpcError(error);
  if (failed) {
    return failed;
  }

  const row = data as { id?: string; open_price?: number } | null;
  if (!row?.id || typeof row.open_price !== "number") {
    return { ok: false, reason: "SERVER_ERROR", message: "The order could not be confirmed." };
  }

  return { ok: true, id: row.id, openPrice: row.open_price };
}

export type SetProtectionResult = { ok: true } | LiveTradeFailure;

export async function setLiveProtection(
  positionId: string,
  stopLoss: number | null,
  takeProfit: number | null,
): Promise<SetProtectionResult> {
  if (!UUID_PATTERN.test(positionId)) {
    return { ok: false, reason: "SERVER_ERROR", message: "Position not found." };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("set_live_protection", {
    p_position_id: positionId,
    p_stop_loss: stopLoss,
    p_take_profit: takeProfit,
  });

  const failed = rpcError(error);
  return failed ?? { ok: true };
}

export type CloseLivePositionResult =
  | { ok: true; realizedPnl: number; closePrice: number }
  | LiveTradeFailure;

export async function closeLivePosition(
  positionId: string,
): Promise<CloseLivePositionResult> {
  if (!UUID_PATTERN.test(positionId)) {
    return { ok: false, reason: "SERVER_ERROR", message: "Position not found." };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("close_live_position", {
    p_position_id: positionId,
  });

  const failed = rpcError(error);
  if (failed) {
    return failed;
  }

  const row = data as { realized_pnl?: number; close_price?: number } | null;
  if (typeof row?.realized_pnl !== "number" || typeof row.close_price !== "number") {
    return { ok: false, reason: "SERVER_ERROR", message: "The position could not be confirmed." };
  }

  return { ok: true, realizedPnl: row.realized_pnl, closePrice: row.close_price };
}

export type PlaceLivePendingResult = { ok: true; id: string } | LiveTradeFailure;

export async function placeLivePendingOrder(input: {
  symbol: string;
  type: string;
  lots: number;
  triggerPrice: number;
  limitPrice?: number;
  stopLoss?: number;
  takeProfit?: number;
  leverage?: number;
}): Promise<PlaceLivePendingResult> {
  if (!PENDING_TYPES.includes(input.type as PendingOrderType)) {
    return { ok: false, reason: "SERVER_ERROR", message: "Invalid pending order type." };
  }
  if (!validLots(input.lots)) {
    return { ok: false, reason: "INVALID_PRICE", message: "Enter a lot size greater than 0." };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("place_live_pending", {
    p_symbol: input.symbol,
    p_type: input.type,
    p_lots: input.lots,
    p_trigger_price: input.triggerPrice,
    p_limit_price: input.limitPrice ?? null,
    p_stop_loss: input.stopLoss ?? null,
    p_take_profit: input.takeProfit ?? null,
    p_leverage: validLeverage(input.leverage),
  });

  const failed = rpcError(error);
  if (failed) {
    return failed;
  }

  const row = data as { id?: string } | null;
  if (!row?.id) {
    return { ok: false, reason: "SERVER_ERROR", message: "The order could not be confirmed." };
  }

  return { ok: true, id: row.id };
}

export type ModifyLivePendingResult = { ok: true } | LiveTradeFailure;

export async function modifyLivePendingOrder(
  orderId: string,
  input: {
    triggerPrice: number;
    limitPrice?: number | null;
    stopLoss?: number | null;
    takeProfit?: number | null;
  },
): Promise<ModifyLivePendingResult> {
  if (!UUID_PATTERN.test(orderId)) {
    return { ok: false, reason: "SERVER_ERROR", message: "Pending order not found." };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("modify_live_pending", {
    p_order_id: orderId,
    p_trigger_price: input.triggerPrice,
    p_limit_price: input.limitPrice ?? null,
    p_stop_loss: input.stopLoss ?? null,
    p_take_profit: input.takeProfit ?? null,
  });

  const failed = rpcError(error);
  return failed ?? { ok: true };
}

export type CancelLivePendingResult = { ok: true } | LiveTradeFailure;

export async function cancelLivePendingOrder(
  orderId: string,
): Promise<CancelLivePendingResult> {
  if (!UUID_PATTERN.test(orderId)) {
    return { ok: false, reason: "SERVER_ERROR", message: "Pending order not found." };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_live_pending", {
    p_order_id: orderId,
  });

  const failed = rpcError(error);
  return failed ?? { ok: true };
}
