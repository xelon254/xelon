"use client";

import { useSyncExternalStore } from "react";

export type PositionProtectionField = "stopLoss" | "takeProfit";

export type PositionProtectionPlacement = {
  positionId: string;
  symbol: string;
  field: PositionProtectionField;
  price: number;
};

export type PositionProtectionPrompt = {
  positionId: string;
  field: PositionProtectionField;
};

export type PositionProtectionState = {
  targetPositionId: string | null;
  prompt: PositionProtectionPrompt | null;
  placement: PositionProtectionPlacement | null;
};

const INITIAL_STATE: PositionProtectionState = {
  targetPositionId: null,
  prompt: null,
  placement: null,
};

const listeners = new Set<() => void>();
let state: PositionProtectionState = INITIAL_STATE;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): PositionProtectionState {
  return state;
}

function getServerSnapshot(): PositionProtectionState {
  return INITIAL_STATE;
}

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

export function getPositionProtectionSnapshot(): PositionProtectionState {
  return state;
}

/** Opens the take-profit / stop-loss chooser for a position. */
export function openPositionProtectionMenu(positionId: string): void {
  if (state.targetPositionId === positionId && state.prompt === null) {
    return;
  }
  state = { ...state, targetPositionId: positionId, prompt: null };
  emit();
}

export function closePositionProtectionMenu(): void {
  if (state.targetPositionId === null) {
    return;
  }
  state = { ...state, targetPositionId: null };
  emit();
}

/** Asks for confirmation before unlocking an existing TP/SL line for dragging. */
export function openPositionProtectionLinePrompt(
  positionId: string,
  field: PositionProtectionField,
): void {
  if (
    state.prompt?.positionId === positionId &&
    state.prompt.field === field &&
    state.targetPositionId === null
  ) {
    return;
  }
  state = {
    ...state,
    targetPositionId: null,
    prompt: { positionId, field },
  };
  emit();
}

export function closePositionProtectionLinePrompt(): void {
  if (state.prompt === null) {
    return;
  }
  state = { ...state, prompt: null };
  emit();
}

/** Starts the draggable starter line after the user picks TP or SL. */
export function startPositionProtectionPlacement(
  placement: PositionProtectionPlacement,
): void {
  state = { targetPositionId: null, prompt: null, placement };
  emit();
}

export function setPositionProtectionPlacementPrice(price: number): void {
  if (!state.placement || state.placement.price === price) {
    return;
  }
  state = {
    ...state,
    placement: { ...state.placement, price },
  };
  emit();
}

export function clearPositionProtectionPlacement(): void {
  if (!state.placement) {
    return;
  }
  state = { ...state, placement: null };
  emit();
}

export function usePositionProtection(): PositionProtectionState {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
