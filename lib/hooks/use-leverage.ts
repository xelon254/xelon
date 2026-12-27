"use client";

import { useSyncExternalStore } from "react";

const STORAGE_KEY = "xelon.leverage";

/** Standard leverage choices, from fully funded up to 1:2000, plus 0 = unlimited. */
export const LEVERAGE_OPTIONS = [
  1, 2, 5, 10, 20, 30, 50, 100, 200, 300, 500, 1000, 2000, 0,
] as const;

export type Leverage = (typeof LEVERAGE_OPTIONS)[number];

export const DEFAULT_LEVERAGE: Leverage = 100;

export function formatLeverage(value: number): string {
  return value === 0 ? "1:Unlimited" : `1:${value}`;
}

const listeners = new Set<() => void>();
let cached: Leverage | null = null;

function normalize(value: unknown): Leverage | null {
  const parsed =
    typeof value === "number" ? value : Number.parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(parsed)) {
    return null;
  }
  return LEVERAGE_OPTIONS.includes(parsed as Leverage)
    ? (parsed as Leverage)
    : null;
}

/** Chosen leverage for this browser; persists across sessions. */
export function getLeverage(): Leverage {
  if (typeof window === "undefined") {
    return DEFAULT_LEVERAGE;
  }
  if (cached === null) {
    let stored: string | null = null;
    try {
      stored = window.localStorage.getItem(STORAGE_KEY);
    } catch {
      stored = null;
    }
    cached = normalize(stored) ?? DEFAULT_LEVERAGE;
  }
  return cached;
}

export function getServerLeverage(): Leverage {
  return DEFAULT_LEVERAGE;
}

export function subscribeLeverage(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setLeverage(value: number): void {
  const next = normalize(value) ?? DEFAULT_LEVERAGE;
  if (cached === next) {
    return;
  }
  cached = next;
  try {
    window.localStorage.setItem(STORAGE_KEY, String(next));
  } catch {
    // Storage is optional; the in-memory choice still applies.
  }
  for (const listener of listeners) {
    listener();
  }
}

export function useLeverage(): Leverage {
  return useSyncExternalStore(
    subscribeLeverage,
    getLeverage,
    getServerLeverage,
  );
}
