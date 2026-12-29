import { NextResponse } from "next/server";

import { isKnownSymbol } from "@/lib/mock/markets";
import { getPublicSupabaseClient } from "@/lib/supabase/public";

export const dynamic = "force-dynamic";

type QuoteRow = {
  symbol: string;
  bid: number | string;
  ask: number | string;
  change_pct: number | string;
};

/**
 * Latest quotes written by the trading worker — the same prices that fill
 * live orders and build the candles.
 */
export async function GET() {
  const supabase = getPublicSupabaseClient();
  const { data, error } = await supabase
    .from("market_quotes")
    .select("symbol, bid, ask, change_pct");

  if (error) {
    return NextResponse.json(
      { error: "Quotes are unavailable right now." },
      { status: 502 },
    );
  }

  const quotes: Record<
    string,
    { bid: number; ask: number; changePct: number }
  > = {};

  for (const row of (data ?? []) as QuoteRow[]) {
    if (!isKnownSymbol(row.symbol)) {
      continue;
    }
    const bid = Number(row.bid);
    const ask = Number(row.ask);
    if (!Number.isFinite(bid) || bid <= 0 || !Number.isFinite(ask)) {
      continue;
    }
    const changePct = Number(row.change_pct);
    quotes[row.symbol] = {
      bid,
      ask: ask > 0 ? ask : bid,
      changePct: Number.isFinite(changePct) ? changePct : 0,
    };
  }

  return NextResponse.json(
    { quotes },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
