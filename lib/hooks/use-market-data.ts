"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { useDataMode } from "@/lib/hooks/use-data-mode";
import { getServices } from "@/lib/services";
import type {
  Candle,
  CandleRequest,
  CandleResult,
  DataMode,
  Quotes,
} from "@/lib/services/types";

export type MarketDataState = {
  quotes: Quotes;
  mode: DataMode;
};

export type MarketCandlesState = CandleResult & {
  loading: boolean;
  available: boolean;
};

export function useMarketData(): MarketDataState {
  const mode = useDataMode();
  const services = getServices(mode);
  const quotes = useSyncExternalStore(
    services.marketData.subscribeQuotes,
    services.marketData.getQuotes,
    services.marketData.getServerQuotes,
  );

  return { quotes, mode };
}

export function useMarketCandles(request: CandleRequest): MarketCandlesState {
  const mode = useDataMode();
  const services = getServices(mode);
  const {
    symbol,
    lastPrice,
    count,
    intervalSec,
    volatility,
    granularity,
    source = "live",
  } = request;
  const historical = source === "historical";

  // Generated history is anchored to the current price. When a live quote
  // arrives far from the static seed the anchor moves, regenerating candles
  // around the real price instead of stretching one bar across the gap.
  const [anchor, setAnchor] = useState(lastPrice);
  const anchorRef = useRef({ symbol, intervalSec, price: lastPrice });

  const shapeChanged =
    anchorRef.current.symbol !== symbol ||
    anchorRef.current.intervalSec !== intervalSec;
  const effectiveAnchor = shapeChanged ? lastPrice : anchor;

  useEffect(() => {
    const previous = anchorRef.current;
    const shapeMoved =
      previous.symbol !== symbol || previous.intervalSec !== intervalSec;
    const drifted =
      previous.price > 0 &&
      Math.abs(lastPrice - previous.price) / previous.price > 0.005;

    if (shapeMoved || drifted) {
      anchorRef.current = { symbol, intervalSec, price: lastPrice };
      setAnchor(lastPrice);
    }
  }, [symbol, intervalSec, lastPrice]);

  const fallback = useMemo(
    () =>
      services.marketData.getCandles({
        symbol,
        lastPrice: effectiveAnchor,
        count,
        intervalSec,
        volatility,
        granularity,
      }),
    [
      services,
      symbol,
      effectiveAnchor,
      count,
      intervalSec,
      volatility,
      granularity,
    ],
  );

  const [remote, setRemote] = useState<{
    key: string;
    candles: Candle[];
  } | null>(null);
  const [loading, setLoading] = useState(
    services.mode === "live" || historical,
  );
  const anchorForFetch = useRef(effectiveAnchor);
  anchorForFetch.current = effectiveAnchor;
  const requestKey = `${services.mode}|${symbol}|${granularity}|${count}|${source}`;

  useEffect(() => {
    let cancelled = false;
    let timer: number | null = null;
    let inFlight = false;
    setLoading(services.mode === "live" || historical);

    const load = (initial: boolean) => {
      if (inFlight) {
        return;
      }
      inFlight = true;
      services.marketData
        .fetchCandles({
          symbol,
          lastPrice: anchorForFetch.current,
          count,
          intervalSec,
          volatility,
          granularity,
          source,
        })
        .then((result) => {
          if (cancelled) {
            return;
          }
          if (historical || result.live) {
            setRemote({ key: requestKey, candles: result.candles });
          }
        })
        .catch(() => {
          // Keep the deterministic fallback candles.
        })
        .finally(() => {
          inFlight = false;
          if (cancelled || !initial) {
            return;
          }
          setLoading(false);
          if (services.mode === "live" && !historical) {
            // Current candle updates come from the live quote stream; fetch
            // closed history less often and pause while the tab is hidden.
            timer = window.setInterval(() => {
              if (document.visibilityState === "visible") {
                load(false);
              }
            }, 15_000);
          }
        });
    };

    const onVisibilityChange = () => {
      if (!historical && document.visibilityState === "visible") {
        load(false);
      }
    };

    load(true);
    if (!historical) {
      document.addEventListener("visibilitychange", onVisibilityChange);
    }

    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (timer !== null) {
        window.clearInterval(timer);
      }
    };
  }, [
    services,
    requestKey,
    symbol,
    count,
    intervalSec,
    volatility,
    granularity,
    source,
    historical,
  ]);

  const liveCandles =
    remote && remote.key === requestKey ? remote.candles : null;

  return {
    candles: historical
      ? liveCandles ?? []
      : liveCandles ?? fallback,
    live: !historical && liveCandles !== null,
    loading: historical ? loading || liveCandles === null : loading,
    available: !historical || (liveCandles !== null && liveCandles.length > 0),
  };
}