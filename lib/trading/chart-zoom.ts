export type ChartZoomRange = {
  from: number;
  to: number;
};

export type ChartZoomState = {
  visibleBars?: number;
  rightOffset?: number;
  priceRange?: ChartZoomRange;
};

export type ChartZoomPatch = {
  visibleBars?: number | null;
  rightOffset?: number | null;
  priceRange?: ChartZoomRange | null;
};

export const CHART_ZOOM_STORAGE_KEY = "xelon:chart-zoom";

type ZoomStore = Record<string, ChartZoomState>;
type ZoomListener = (state: ChartZoomState | null, source: string) => void;

const listeners = new Map<string, Set<ZoomListener>>();
let cache: ZoomStore | null = null;

function hasStorage() {
  return typeof window !== "undefined";
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function normalizePriceRange(value: unknown): ChartZoomRange | undefined {
  if (!value || typeof value !== "object") {
    return undefined;
  }
  const raw = value as Record<string, unknown>;
  const from = finiteNumber(raw.from);
  const to = finiteNumber(raw.to);
  if (from === null || to === null || from <= 0 || to <= from) {
    return undefined;
  }
  return { from, to };
}

function normalizeState(value: unknown): ChartZoomState | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const raw = value as Record<string, unknown>;
  const state: ChartZoomState = {};
  const visibleBars = finiteNumber(raw.visibleBars);
  const rightOffset = finiteNumber(raw.rightOffset);
  if (
    visibleBars !== null &&
    rightOffset !== null &&
    visibleBars >= 1 &&
    visibleBars <= 100000 &&
    Math.abs(rightOffset) <= 100000
  ) {
    state.visibleBars = visibleBars;
    state.rightOffset = rightOffset;
  }
  const priceRange = normalizePriceRange(raw.priceRange);
  if (priceRange) {
    state.priceRange = priceRange;
  }
  return Object.keys(state).length > 0 ? state : null;
}

function normalizeStore(value: unknown): ZoomStore {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  const store: ZoomStore = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    const state = normalizeState(entry);
    if (key && state) {
      store[key] = state;
    }
  }
  return store;
}

function loadStore(): ZoomStore {
  if (!hasStorage()) {
    return cache ?? {};
  }
  if (cache) {
    return cache;
  }
  try {
    const raw = window.localStorage.getItem(CHART_ZOOM_STORAGE_KEY);
    cache = raw ? normalizeStore(JSON.parse(raw) as unknown) : {};
  } catch {
    cache = {};
  }
  return cache;
}

function samePriceRange(
  first: ChartZoomRange | undefined,
  second: ChartZoomRange | undefined,
) {
  if (!first || !second) {
    return first === second;
  }
  return (
    Math.abs(first.from - second.from) < 1e-9 &&
    Math.abs(first.to - second.to) < 1e-9
  );
}

function sameState(first: ChartZoomState | null, second: ChartZoomState | null) {
  return JSON.stringify(first ?? null) === JSON.stringify(second ?? null);
}

function notify(key: string, state: ChartZoomState | null, source: string) {
  const current = listeners.get(key);
  if (!current) {
    return;
  }
  for (const listener of [...current]) {
    listener(state, source);
  }
}

function handleStorage(event: StorageEvent) {
  if (event.key !== CHART_ZOOM_STORAGE_KEY) {
    return;
  }
  cache = null;
  const store = loadStore();
  for (const key of listeners.keys()) {
    notify(key, store[key] ?? null, "storage");
  }
}

export function readChartZoom(key: string): ChartZoomState | null {
  if (!key) {
    return null;
  }
  return loadStore()[key] ?? null;
}

export function updateChartZoom(
  key: string,
  source: string,
  patch: ChartZoomPatch,
): ChartZoomState | null {
  if (!key) {
    return null;
  }
  const store = loadStore();
  const previous = store[key] ?? null;
  const next: Record<string, unknown> = { ...(previous ?? {}) };

  if (patch.visibleBars === null) {
    delete next.visibleBars;
  } else if (patch.visibleBars !== undefined) {
    next.visibleBars = patch.visibleBars;
  }
  if (patch.rightOffset === null) {
    delete next.rightOffset;
  } else if (patch.rightOffset !== undefined) {
    next.rightOffset = patch.rightOffset;
  }
  if (patch.priceRange === null) {
    delete next.priceRange;
  } else if (patch.priceRange !== undefined) {
    next.priceRange = patch.priceRange;
  }

  const normalized = normalizeState(next);
  if (normalized) {
    store[key] = normalized;
  } else {
    delete store[key];
  }

  if (sameState(previous, normalized)) {
    return normalized;
  }

  if (hasStorage()) {
    try {
      window.localStorage.setItem(CHART_ZOOM_STORAGE_KEY, JSON.stringify(store));
    } catch {
      // Quota or privacy mode: keep the zoom in the in-memory cache.
    }
  }
  notify(key, normalized, source);
  return normalized;
}

export function subscribeChartZoom(key: string, listener: ZoomListener) {
  if (!key) {
    return () => undefined;
  }
  let set = listeners.get(key);
  if (!set) {
    set = new Set();
    listeners.set(key, set);
  }
  set.add(listener);

  if (listeners.size === 1 && hasStorage()) {
    window.addEventListener("storage", handleStorage);
  }

  return () => {
    const current = listeners.get(key);
    if (!current) {
      return;
    }
    current.delete(listener);
    if (current.size === 0) {
      listeners.delete(key);
    }
    if (listeners.size === 0 && hasStorage()) {
      window.removeEventListener("storage", handleStorage);
    }
  };
}

export function storedPriceRangeEquals(
  first: ChartZoomRange | null | undefined,
  second: ChartZoomRange | null | undefined,
) {
  return samePriceRange(first ?? undefined, second ?? undefined);
}
