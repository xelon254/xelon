import {
  derivSymbolFor,
  instrumentFromDerivSymbol,
  instruments,
} from "@/lib/mock/markets";
import { generateCandles } from "@/lib/mock/ohlc";
import {
  buildInitialQuotes,
  createDemoMarketDataService,
} from "@/lib/services/demo/market-data";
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

const INITIAL_QUOTES = buildInitialQuotes();

const INITIAL_PREVIOUS_CLOSE: Record<string, number> = Object.fromEntries(
  instruments.map((instrument) => [
    instrument.symbol,
    instrument.bid / (1 + instrument.changePct / 100),
  ]),
);

type DerivTick = {
  symbol: string;
  quote: number;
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
  return typeof tick.symbol === "string" && typeof tick.quote === "number";
}

function round(value: number, precision: number): number {
  return Number(value.toFixed(precision));
}

/**
 * Live quotes from the Deriv tick stream. A simulated feed runs underneath so
 * every instrument keeps moving even before (or instead of) a live tick, and
 * live ticks override the simulation per symbol. The socket reconnects with
 * capped backoff and never blanks the UI.
 */
class LiveMarketDataService implements MarketDataService {
  readonly mode = "live" as const;

  private quotes: Quotes = INITIAL_QUOTES;
  private simQuotes: Quotes = INITIAL_QUOTES;
  private liveQuotes: Quotes = {};
  private readonly previousClose: Record<string, number> = {
    ...INITIAL_PREVIOUS_CLOSE,
  };
  private readonly listeners = new Set<(quotes: Quotes) => void>();
  private simulator: MarketDataService | null = null;
  private unsubscribeSimulator: (() => void) | null = null;
  private socket: WebSocket | null = null;
  private retryTimer: number | null = null;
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

    if (!this.simulator) {
      const demo = createDemoMarketDataService();
      this.simulator = demo;
      this.simQuotes = demo.getQuotes();
      this.unsubscribeSimulator = demo.subscribeQuotes((quotes) => {
        this.simQuotes = quotes;
        this.recompute();
      });
    }

    this.recompute();
    this.connect();
  }

  private recompute(): void {
    this.quotes = { ...this.simQuotes, ...this.liveQuotes };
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
      socket.send(
        JSON.stringify({
          ticks: instruments.map(derivSymbolFor),
          subscribe: 1,
        }),
      );
    };

    socket.onmessage = (event) => {
      let payload: unknown;
      try {
        payload = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (!isDerivTickMessage(payload)) {
        return;
      }

      const instrument = instrumentFromDerivSymbol(payload.tick.symbol);
      if (!instrument) {
        return;
      }

      const symbol = instrument.symbol;
      const bid = payload.tick.quote;
      const previous = this.previousClose[symbol] ?? bid;
      const quote: Quote = {
        symbol,
        bid,
        ask: round(bid + instrument.spread, instrument.precision),
        spread: instrument.spread,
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
    if (this.unsubscribeSimulator) {
      this.unsubscribeSimulator();
      this.unsubscribeSimulator = null;
    }
    this.simulator = null;
    this.simQuotes = INITIAL_QUOTES;
    this.liveQuotes = {};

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
