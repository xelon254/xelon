import type { Candle, CandleRequest, CandleResult } from "./types";

export async function fetchHistoricalCandles(
  request: CandleRequest,
): Promise<CandleResult> {
  try {
    const params = new URLSearchParams({
      symbol: request.symbol,
      granularity: request.granularity,
      count: String(request.count),
      source: "historical",
    });
    const response = await fetch(`/api/candles?${params.toString()}`, {
      cache: "no-store",
    });
    if (!response.ok) {
      return { candles: [], live: false };
    }
    const payload = (await response.json()) as { candles?: Candle[] };
    const candles = Array.isArray(payload.candles) ? payload.candles : [];
    return { candles, live: false };
  } catch {
    return { candles: [], live: false };
  }
}
