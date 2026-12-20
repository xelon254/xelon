import { NextResponse } from "next/server";

import { isKnownSymbol } from "@/lib/mock/markets";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const ALLOWED_INTERVALS = new Set(["M5", "M15", "H1", "H4", "D"]);

type CandleRow = {
  open_time: string;
  open: number | string;
  high: number | string;
  low: number | string;
  close: number | string;
};

/**
 * Serves OHLC candles aggregated by the trading worker from the same Deriv
 * ticks that price live executions.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const symbol = (url.searchParams.get("symbol") ?? "").toUpperCase();
  const granularity = url.searchParams.get("granularity") ?? "H1";
  const countParam = Number(url.searchParams.get("count") ?? 110);
  const count = Number.isFinite(countParam)
    ? Math.min(Math.max(Math.trunc(countParam), 20), 300)
    : 110;

  if (!isKnownSymbol(symbol) || !ALLOWED_INTERVALS.has(granularity)) {
    return NextResponse.json(
      { error: "Unsupported instrument or granularity." },
      { status: 400 },
    );
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("candles")
    .select("open_time, open, high, low, close")
    .eq("symbol", symbol)
    .eq("interval", granularity)
    .order("open_time", { ascending: false })
    .limit(count);

  if (error) {
    return NextResponse.json(
      { error: "Candles are unavailable right now." },
      { status: 502 },
    );
  }

  const candles = ((data ?? []) as CandleRow[])
    .map((row) => ({
      time: Math.floor(new Date(row.open_time).getTime() / 1000),
      open: Number(row.open),
      high: Number(row.high),
      low: Number(row.low),
      close: Number(row.close),
    }))
    .reverse();

  return NextResponse.json(
    { candles },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
