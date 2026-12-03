"use client";

import { useMemo } from "react";

import { useDataMode } from "@/lib/hooks/use-data-mode";
import { getServices } from "@/lib/services";
import type {
  CancelPendingOrderResult,
  ClosePositionResult,
  DataMode,
  ModifyPendingOrderRequest,
  ModifyPositionRequest,
  PendingOrderResult,
  PlaceOrderRequest,
  PlaceOrderResult,
  PlacePendingOrderRequest,
  PositionResult,
} from "@/lib/services/types";

export type ExecutionState = {
  mode: DataMode;
  placeOrder: (request: PlaceOrderRequest) => Promise<PlaceOrderResult>;
  placePendingOrder: (
    request: PlacePendingOrderRequest,
  ) => Promise<PendingOrderResult>;
  modifyPosition: (
    id: string,
    request: ModifyPositionRequest,
  ) => Promise<PositionResult>;
  modifyPendingOrder: (
    id: string,
    request: ModifyPendingOrderRequest,
  ) => Promise<PendingOrderResult>;
  cancelPendingOrder: (id: string) => Promise<CancelPendingOrderResult>;
  closePosition: (id: string, price: number) => Promise<ClosePositionResult>;
};

export function useExecution(): ExecutionState {
  const mode = useDataMode();
  const services = getServices(mode);

  return useMemo(
    () => ({
      mode: services.execution.mode,
      placeOrder: services.execution.placeOrder,
      placePendingOrder: services.execution.placePendingOrder,
      modifyPosition: services.execution.modifyPosition,
      modifyPendingOrder: services.execution.modifyPendingOrder,
      cancelPendingOrder: services.execution.cancelPendingOrder,
      closePosition: services.execution.closePosition,
    }),
    [services],
  );
}
