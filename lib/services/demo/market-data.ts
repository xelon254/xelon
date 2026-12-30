import { instruments } from "@/lib/mock/markets";
import { generateCandles } from "@/lib/mock/ohlc";
import { fetchHistoricalCandles } from "@/lib/services/historical-candles";
import { clamp } from "@/lib/utils";
import type {
  Candle,
  CandleRequest,
  CandleResult,
  MarketDataService,
  Quote,
  Quotes,
} from "@/lib/services/types";

const TICK_INTERVAL_MS = 2400;

function round(value: number, precision: number): number {
  return Number(value.toFixed(precision));
}

function previousCloseFor(bid: number, changePct: number): number {
  return bid / (1 + changePct / 100);
}

export function buildInitialQuotes(): Quotes {
  return Object.fromEntries(
    instruments.map((instrument) => {
      const quote: Quote = {
        symbol: instrument.symbol,
        bid: instrument.bid,
        ask: round(instrument.bid + instrument.spread, instrument.precision),
        spread: instrument.spread,
        changePct: instrument.changePct,
        precision: instrument.precision,
      };
      return [instrument.symbol, quote];
    }),
  );
}

const INITIAL_QUOTES = buildInitialQuotes();

const INITIAL_PREVIOUS_CLOSE: Record<string, number> = Object.fromEntries(
  instruments.map((instrument) => [
    instrument.symbol,
    previousCloseFor(instrument.bid, instrument.changePct),
  ]),
);

/**
 * Simulated tick stream with a gentle random walk. This is the
 * implementation behind the demo adapters — it is never used directly by
 * components and is only reachable through {@link MarketDataService}.
 */
class DemoMarketDataService implements MarketDataService {
  readonly mode = "demo" as const;

  private quotes: Quotes = INITIAL_QUOTES;
  private readonly previousClose: Record<string, number> = {
    ...INITIAL_PREVIOUS_CLOSE,
  };
  private readonly listeners = new Set<(quotes: Quotes) => void>();
  private timer: number | null = null;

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
    return {
      candles: this.getCandles(request),
      live: false,
    };
  };

  private start(): void {
    if (typeof window === "undefined" || this.timer !== null) {
      return;
    }
    this.timer = window.setInterval(this.tick, TICK_INTERVAL_MS);
  }

  private stop(): void {
    if (this.timer === null) {
      return;
    }
    window.clearInterval(this.timer);
    this.timer = null;
  }

  private tick = (): void => {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") {
      return;
    }

    const next: Quotes = {};

    for (const instrument of instruments) {
      const quote = this.quotes[instrument.symbol];
      if (!quote) {
        continue;
      }

      const previousClose = this.previousClose[instrument.symbol];
      const drift = (Math.random() - 0.5) * instrument.tick * 1.7;
      const bid = round(
        clamp(
          quote.bid + drift,
          instrument.bid * 0.994,
          instrument.bid * 1.006,
        ),
        instrument.precision,
      );

      next[instrument.symbol] = {
        ...quote,
        bid,
        ask: round(bid + instrument.spread, instrument.precision),
        changePct: ((bid - previousClose) / previousClose) * 100,
      };
    }

    this.quotes = next;
    for (const listener of this.listeners) {
      listener(this.quotes);
    }
  };
}

export function createDemoMarketDataService(): MarketDataService {
  return new DemoMarketDataService();
}