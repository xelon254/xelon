"use client";

import Link from "next/link";
import { ArrowRight, ArrowDownRight, ArrowUpRight } from "lucide-react";

import { useMarketData } from "@/lib/hooks/use-market-data";
import {
  getInstrument,
  tickerSymbols,
} from "@/lib/mock/markets";
import { formatPrice, formatSignedPercent } from "@/lib/utils";

type TickerItem = {
  symbol: string;
  price: string;
  changePct: number;
};

function TickerChip({ item, hidden }: { item: TickerItem; hidden: boolean }) {
  const positive = item.changePct >= 0;
  const Icon = positive ? ArrowUpRight : ArrowDownRight;

  return (
    <span
      aria-hidden={hidden}
      className="inline-flex items-center gap-3 rounded-full border border-line/80 bg-panel/80 py-1.5 pl-3.5 pr-2.5"
    >
      <span className="text-[11px] font-semibold tracking-wide text-foreground/90">
        {item.symbol}
      </span>
      <span className="font-mono text-xs tabular-nums text-foreground/80">
        {item.price}
      </span>
      <span
        className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums ${
          positive ? "bg-brand/10 text-brand" : "bg-loss/10 text-loss"
        }`}
      >
        <Icon className="h-2.5 w-2.5" aria-hidden="true" />
        {formatSignedPercent(item.changePct)}
      </span>
    </span>
  );
}

export function TickerStrip() {
  const { quotes, mode } = useMarketData();

  const items: TickerItem[] = tickerSymbols.flatMap((symbol) => {
    const quote = quotes[symbol];
    if (!quote) {
      return [];
    }
    const instrument = getInstrument(symbol);
    return [
      {
        symbol,
        price: formatPrice(quote.bid, instrument.precision),
        changePct: quote.changePct,
      },
    ];
  });

  return (
    <section
      aria-label="Live market prices"
      className="border-y border-line/70 bg-panel-soft/60"
    >
      <div className="container py-3">
        <div className="flex items-center gap-4">
          <div className="hidden shrink-0 items-center gap-2 text-[10px] uppercase tracking-[0.14em] text-muted-foreground lg:flex">
            <span className="h-1.5 w-1.5 animate-pulse-dot rounded-full bg-primary" />
            {mode === "live" ? "Live feed" : "Practice feed"}
          </div>

          <div className="ticker-mask group relative min-w-0 flex-1 overflow-hidden">
            <div className="ticker-track flex w-max animate-marquee group-hover:[animation-play-state:paused]">
              {[false, true].map((isDuplicate) => (
                <div
                  key={isDuplicate ? "duplicate" : "primary"}
                  className="flex shrink-0 items-center gap-2 pr-2"
                >
                  {items.map((item) => (
                    <TickerChip
                      key={`${isDuplicate ? "dup" : "main"}-${item.symbol}`}
                      item={item}
                      hidden={isDuplicate}
                    />
                  ))}
                </div>
              ))}
            </div>
          </div>

          <Link
            href="/signup"
            className="hidden shrink-0 items-center gap-1 text-xs font-medium text-brand transition-colors hover:text-brand/80 sm:inline-flex"
          >
            Open account
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
      </div>
    </section>
  );
}