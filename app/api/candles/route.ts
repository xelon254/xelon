import { NextResponse } from "next/server";

import { isKnownSymbol } from "@/lib/mock/markets";
import { getPublicSupabaseClient } from "@/lib/supabase/public";

export const dynamic = "force-dynamic";

const STORED_INTERVALS = new Set([
  "M1",
  "M5",
  "M15",
  "M30",
  "H1",
  "H4",
  "D",
]);
const DERIVED_INTERVALS = new Set(["W1", "MN"]);
const DERIVED_SOURCE_LIMIT = 2000;
const MAX_CANDLE_COUNT = 2000;

type CandleRow = {
  open_time: string;
  open: number | string;
  high: number | string;
  low: number | string;
  close: number | string;
  volume?: number | string | null;
};

type Candle = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
};

function toCandles(rows: CandleRow[]): Candle[] {
  return rows.map((row) => {
    const candle: Candle = {
      time: Math.floor(new Date(row.open_time).getTime() / 1000),
      open: Number(row.open),
      high: Number(row.high),
      low: Number(row.low),
      close: Number(row.close),
    };
    if (row.volume !== undefined && row.volume !== null) {
      const volume = Number(row.volume);
      if (Number.isFinite(volume)) {
        candle.volume = volume;
      }
    }
    return candle;
  });
}

function bucketStart(sec: number, granularity: "W1" | "MN"): number {
  const date = new Date(sec * 1000);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  if (granularity === "MN") {
    return Date.UTC(year, month, 1) / 1000;
  }
  const day = date.getUTCDate();
  const daysSinceMonday = (date.getUTCDay() + 6) % 7;
  return Date.UTC(year, month, day - daysSinceMonday) / 1000;
}

function aggregate(candles: Candle[], granularity: "W1" | "MN"): Candle[] {
  const buckets = new Map<number, Candle>();
  for (const candle of candles) {
    const time = bucketStart(candle.time, granularity);
    const existing = buckets.get(time);
    if (!existing) {
      buckets.set(time, { ...candle, time });
      continue;
    }
    existing.high = Math.max(existing.high, candle.high);
    existing.low = Math.min(existing.low, candle.low);
    existing.close = candle.close;
    if (candle.volume !== undefined) {
      existing.volume = (existing.volume ?? 0) + candle.volume;
    }
  }
  return Array.from(buckets.values()).sort((a, b) => a.time - b.time);
}

/**
 * Serves OHLC candles aggregated by the trading worker from the same Deriv
 * ticks that price live executions. Weekly/monthly bars are aggregated from
 * the stored daily candles.
 *
 * `source=historical` serves provider-imported OHLCV rows (with volume) from
 * public.historical_candles; the live path above is unchanged.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const symbol = (url.searchParams.get("symbol") ?? "").toUpperCase();
  const granularity = url.searchParams.get("granularity") ?? "H1";
  const countParam = Number(url.searchParams.get("count") ?? 110);
  const count = Number.isFinite(countParam)
    ? Math.min(Math.max(Math.trunc(countParam), 20), MAX_CANDLE_COUNT)
    : 110;
  const source =
    url.searchParams.get("source") === "historical" ? "historical" : "live";

  const stored = STORED_INTERVALS.has(granularity);
  const derived = DERIVED_INTERVALS.has(granularity);
  if (!isKnownSymbol(symbol) || (!stored && !derived)) {
    return NextResponse.json(
      { error: "Unsupported instrument or granularity." },
      { status: 400 },
    );
  }

  const supabase = getPublicSupabaseClient();

  if (derived) {
    const query =
      source === "historical"
        ? supabase
            .from("historical_candles")
            .select("open_time, open, high, low, close, volume")
            .eq("symbol", symbol)
            .eq("interval", "D")
        : supabase
            .from("candles")
            .select("open_time, open, high, low, close")
            .eq("symbol", symbol)
            .eq("interval", "D");
    const { data, error } = await query
      .order("open_time", { ascending: false })
      .limit(DERIVED_SOURCE_LIMIT);

    if (error) {
      return NextResponse.json(
        { error: "Candles are unavailable right now." },
        { status: 502 },
      );
    }

    const candles = aggregate(
      toCandles((data ?? []) as CandleRow[]).reverse(),
      granularity as "W1" | "MN",
    ).slice(-count);

    return NextResponse.json(
      { candles },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const query =
    source === "historical"
      ? supabase
          .from("historical_candles")
          .select("open_time, open, high, low, close, volume")
          .eq("symbol", symbol)
          .eq("interval", granularity)
      : supabase
          .from("candles")
          .select("open_time, open, high, low, close")
          .eq("symbol", symbol)
          .eq("interval", granularity);
  const { data, error } = await query
    .order("open_time", { ascending: false })
    .limit(count);

  if (error) {
    return NextResponse.json(
      { error: "Candles are unavailable right now." },
      { status: 502 },
    );
  }

  const candles = toCandles((data ?? []) as CandleRow[]).reverse();

  return NextResponse.json(
    { candles },
    {
      headers: {
        "Cache-Control":
          source === "historical" ? "private, max-age=300" : "private, no-store",
      },
    },
  );
}
