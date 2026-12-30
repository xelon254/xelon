import {
  derivSymbolFor,
  instrumentFromDerivSymbol,
  instruments,
} from "@/lib/mock/markets";
import { generateCandles } from "@/lib/mock/ohlc";
import { simulatedQuote } from "@/lib/mock/simulated.mjs";
import { fetchHistoricalCandles } from "@/lib/services/historical-candles";
import { buildInitialQuotes } from "@/lib/services/demo/market-data";
import type {
  Candle,
  CandleRequest,
  CandleResult,
  MarketDataService,
  Quote,
  Quotes,
} from "@/lib/services/types";

// Legacy host (ws.derivws.com) is retired: it now answers 520 at the edge.
const DERIV_WS_URL = "wss://api.derivws.com/trading/v1/options/ws/public";
const MAX_BACKOFF_MS = 30_000;
const QUOTE_REFRESH_MS = 30_000;
const SIMULATED_TICK_MS = 2400;

// Hydration snapshot only; replaced on mount by the worker's real quotes.
const INITIAL_QUOTES = buildInitialQuotes();

type DerivTick = {
  symbol: string;
  quote?: number;
  bid?: number;
  ask?: number;
};

type DerivTickMessage = {
  tick: DerivTick;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Type guard for a Deriv tick payload — no unchecked casts. */
function isDerivTickMessage(value: unknown): value is DerivTickMessage {
  if (!isRecord(value)) {
    return false;
  }
  const tick = value.tick;
  if (!isRecord(tick)) {
    return false;
  }
  if (typeof tick.symbol !== "string") {
    return false;
  }
  return typeof tick.bid === "number" || typeof tick.quote === "number";
}

function round(value: number, precision: number): number {
  return Number(value.toFixed(precision));
}

/**
 * Live quotes from Deriv. Symbols receive live ticks only while their market
 * is open, so every symbol is subscribed individually (a closed-market error
 * on one symbol would otherwise reject a combined request). The worker's
 * market_quotes table seeds and backfills the rest — no simulated prices are
 * mixed in, so closed markets stay frozen at their last real quote.
 */
class LiveMarketDataService implements MarketDataService {
  readonly mode = "live" as const;

  private quotes: Quotes = INITIAL_QUOTES;
  private serverQuotes: Quotes = {};
  private liveQuotes: Quotes = {};
  private previousClose: Record<string, number> = {};
  private readonly listeners = new Set<(quotes: Quotes) => void>();
  private socket: WebSocket | null = null;
  private retryTimer: number | null = null;
  private refreshTimer: number | null = null;
  private simulatedTimer: number | null = null;
  private failures = 0;
  private stopped = true;

  getQuotes = (): Quotes => this.quotes;

  getServerQuotes = (): Quotes => INITIAL_QUOTES;

  subscribeQuotes = (listener: (quotes: Quotes) => void): (() => void) => {
    this.listeners.add(listener);
    if (this.listeners.size === 1) {
      this.start();
    }
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) {
        this.stop();
      }
    };
  };

  getCandles = (request: CandleRequest): Candle[] =>
    generateCandles({
      symbol: request.symbol,
      lastPrice: request.lastPrice,
      count: request.count,
      intervalSec: request.intervalSec,
      volatility: request.volatility,
    });

  fetchCandles = async (request: CandleRequest): Promise<CandleResult> => {
    if (request.source === "historical") {
      return fetchHistoricalCandles(request);
    }
    try {
      const params = new URLSearchParams({
        symbol: request.symbol,
        granularity: request.granularity,
        count: String(request.count),
      });
      const response = await fetch(`/api/candles?${params.toString()}`, {
        cache: "no-store",
      });
      if (!response.ok) {
        return { candles: this.getCandles(request), live: false };
      }
      const payload = (await response.json()) as { candles?: Candle[] };
      const candles = Array.isArray(payload.candles) ? payload.candles : [];
      if (candles.length === 0) {
        return { candles: this.getCandles(request), live: false };
      }
      return { candles, live: true };
    } catch {
      return { candles: this.getCandles(request), live: false };
    }
  };

  private start(): void {
    if (typeof window === "undefined") {
      return;
    }
    this.stopped = false;
    this.failures = 0;

    this.updateSimulatedQuotes();
    this.recompute();
    void this.refreshQuotes();
    this.refreshTimer = window.setInterval(() => {
      void this.refreshQuotes();
    }, QUOTE_REFRESH_MS);
    this.simulatedTimer = window.setInterval(() => {
      this.updateSimulatedQuotes();
      this.recompute();
    }, SIMULATED_TICK_MS);
    this.connect();
  }

  private updateSimulatedQuotes(): void {
    const nowSec = Date.now() / 1000;
    const next = { ...this.liveQuotes };
    for (const instrument of instruments) {
      if (!instrument.simulated) {
        continue;
      }
      const quote = simulatedQuote(instrument, nowSec);
      next[instrument.symbol] = {
        symbol: instrument.symbol,
        bid: quote.bid,
        ask: quote.ask,
        spread: Math.max(0, instrument.spread),
        changePct: quote.changePct,
        precision: instrument.precision,
      };
    }
    this.liveQuotes = next;
  }

  private async refreshQuotes(): Promise<void> {
    try {
      const response = await fetch("/api/quotes", { cache: "no-store" });
      if (!response.ok) {
        return;
      }
      const payload = (await response.json()) as {
        quotes?: Record<string, { bid: number; ask: number; changePct: number }>;
      };
      if (!payload.quotes) {
        return;
      }

      const next: Quotes = {};
      for (const instrument of instruments) {
        const row = payload.quotes[instrument.symbol];
        if (!row || !Number.isFinite(row.bid) || row.bid <= 0) {
          continue;
        }
        const bid = round(row.bid, instrument.precision);
        const rawAsk = Number.isFinite(row.ask) && row.ask >= row.bid ? row.ask : row.bid;
        const ask = round(rawAsk, instrument.precision);
        next[instrument.symbol] = {
          symbol: instrument.symbol,
          bid,
          ask,
          spread: Math.max(0, rawAsk - row.bid),
          changePct: Number.isFinite(row.changePct) ? row.changePct : 0,
          precision: instrument.precision,
        };
        if (
          Number.isFinite(row.changePct) &&
          row.changePct > -100 &&
          row.changePct !== 0
        ) {
          this.previousClose[instrument.symbol] =
            row.bid / (1 + row.changePct / 100);
        }
      }
      this.serverQuotes = next;
      this.recompute();
    } catch {
      // Keep the last known quotes; live ticks still update open markets.
    }
  }

  private recompute(): void {
    this.quotes = {
      ...INITIAL_QUOTES,
      ...this.serverQuotes,
      ...this.liveQuotes,
    };
    this.emit();
  }

  private connect(): void {
    if (typeof window === "undefined" || this.stopped) {
      return;
    }

    let socket: WebSocket;
    try {
      socket = new WebSocket(DERIV_WS_URL);
    } catch {
      this.handleFailure();
      return;
    }
    this.socket = socket;

    socket.onopen = () => {
      this.failures = 0;
      // Deriv rejects a combined request when any symbol's market is closed,
      // so each symbol is subscribed on its own.
      for (const instrument of instruments) {
        if (instrument.simulated) {
          continue;
        }
        socket.send(
          JSON.stringify({ ticks: derivSymbolFor(instrument), subscribe: 1 }),
        );
      }
      void this.refreshQuotes();
    };

    socket.onmessage = (event) => {
      let payload: unknown;
      try {
        payload = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (isRecord(payload) && payload.error) {
        return;
      }
      if (!isDerivTickMessage(payload)) {
        return;
      }

      const tick = payload.tick;
      const instrument = instrumentFromDerivSymbol(tick.symbol);
      if (!instrument) {
        return;
      }

      const rawBid = typeof tick.bid === "number" ? tick.bid : tick.quote;
      if (typeof rawBid !== "number" || !Number.isFinite(rawBid) || rawBid <= 0) {
        return;
      }
      const rawAsk =
        typeof tick.ask === "number" && tick.ask >= rawBid
          ? tick.ask
          : rawBid + instrument.spread;
      const bid = round(rawBid, instrument.precision);
      const ask = round(rawAsk, instrument.precision);

      const symbol = instrument.symbol;
      let previous = this.previousClose[symbol];
      if (!previous || previous <= 0) {
        previous = bid;
        this.previousClose[symbol] = previous;
      }
      const quote: Quote = {
        symbol,
        bid,
        ask,
        spread: Math.max(0, rawAsk - rawBid),
        changePct: ((bid - previous) / previous) * 100,
        precision: instrument.precision,
      };

      this.liveQuotes = { ...this.liveQuotes, [symbol]: quote };
      this.recompute();
    };

    socket.onerror = () => {
      socket.close();
    };

    socket.onclose = () => {
      if (this.socket === socket) {
        this.socket = null;
      }
      this.handleFailure();
    };
  }

  private handleFailure(): void {
    if (typeof window === "undefined" || this.stopped) {
      return;
    }

    this.failures += 1;
    const delay = Math.min(
      MAX_BACKOFF_MS,
      1000 * 2 ** Math.min(this.failures - 1, 5),
    );
    this.retryTimer = window.setTimeout(() => {
      this.retryTimer = null;
      this.connect();
    }, delay);
  }

  private stop(): void {
    if (typeof window === "undefined") {
      return;
    }
    this.stopped = true;

    if (this.retryTimer !== null) {
      window.clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    if (this.refreshTimer !== null) {
      window.clearInterval(this.refreshTimer);
      this.refreshTimer = null;
    }
    if (this.simulatedTimer !== null) {
      window.clearInterval(this.simulatedTimer);
      this.simulatedTimer = null;
    }
    this.serverQuotes = {};
    this.liveQuotes = {};
    this.previousClose = {};

    const socket = this.socket;
    if (socket) {
      socket.onopen = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
      socket.close();
      this.socket = null;
    }
    this.failures = 0;
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener(this.quotes);
    }
  }
}

export function createLiveMarketDataService(): MarketDataService {
  return new LiveMarketDataService();
}
