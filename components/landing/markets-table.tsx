"use client";

import Link from "next/link";
import { ArrowDownRight, ArrowRight, ArrowUpRight } from "lucide-react";

import { Button } from "@/components/ui/button";
import { InstrumentIcon } from "@/components/instrument-icon";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { instruments } from "@/lib/mock/markets";
import { useMarketData } from "@/lib/hooks/use-market-data";
import { formatPips, spreadPips } from "@/lib/trading/calc";
import { formatPrice, formatSignedPercent } from "@/lib/utils";

const categoryTone: Record<string, string> = {
  Forex: "text-sky-700/80 dark:text-sky-300/80",
  Metals: "text-amber-700/80 dark:text-amber-300/80",
  Crypto: "text-orange-700/80 dark:text-orange-300/80",
  Synthetics: "text-violet-700/80 dark:text-violet-300/80",
};

export function MarketsTable() {
  const { quotes } = useMarketData();

  return (
    <section id="markets" className="scroll-mt-20">
      <div className="container py-20 sm:py-24">
        <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
          <div className="max-w-xl">
            <p className="eyebrow">Markets</p>
            <h2 className="mt-3 text-[2rem] font-semibold leading-[1.05] sm:text-[2.5rem]">
              One account. {instruments.length} markets.
            </h2>
            <p className="mt-4 text-pretty text-sm leading-relaxed text-muted-foreground sm:text-[15px]">
              Forex, metals, crypto, and synthetic indices — all with
              zero-spread bid/ask pricing that ticks while you watch.
            </p>
          </div>
          <Button asChild variant="outline" className="hidden sm:inline-flex">
            <Link href="/signup">
              Open account
              <ArrowRight aria-hidden="true" />
            </Link>
          </Button>
        </div>

        <div className="mt-8 overflow-hidden rounded-xl border border-line bg-panel shadow-panel">
          <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <span className="h-1.5 w-1.5 animate-pulse-dot rounded-full bg-primary" />
              Live prices
            </div>
            <span className="text-[10px] text-muted-foreground/60">
              Updates every ~2.4s
            </span>
          </div>

          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="pl-4">Instrument</TableHead>
                <TableHead className="text-right">Bid</TableHead>
                <TableHead className="hidden text-right sm:table-cell">
                  Ask
                </TableHead>
                <TableHead className="hidden text-right md:table-cell">
                  Spread
                </TableHead>
                <TableHead className="pr-4 text-right">24h change</TableHead>
                <TableHead className="hidden pr-4 text-right sm:table-cell">
                  Trade
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {instruments.map((instrument) => {
                const quote = quotes[instrument.symbol];
                if (!quote) {
                  return null;
                }
                const positive = quote.changePct >= 0;
                const ChangeIcon = positive ? ArrowUpRight : ArrowDownRight;

                return (
                  <TableRow key={instrument.symbol}>
                    <TableCell className="pl-4">
                      <div className="flex items-center gap-3">
                        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-line bg-foreground/[0.03]">
                          <InstrumentIcon
                            symbol={instrument.symbol}
                            category={instrument.category}
                            size={18}
                          />
                        </span>
                        <div className="min-w-0">
                          <p className="text-[13px] font-medium leading-tight">
                            {instrument.symbol}
                          </p>
                          <p className="mt-0.5 max-w-[11rem] truncate text-[11px] text-muted-foreground">
                            {instrument.name}
                          </p>
                        </div>
                        <span
                          className={`ml-1 hidden text-[10px] ${categoryTone[instrument.category] ?? "text-muted-foreground"}`}
                        >
                          {instrument.category}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="text-right font-mono text-[13px] tabular-nums text-foreground/90">
                      {formatPrice(quote.bid, instrument.precision)}
                    </TableCell>
                    <TableCell className="hidden text-right font-mono text-[13px] tabular-nums text-muted-foreground sm:table-cell">
                      {formatPrice(quote.ask, instrument.precision)}
                    </TableCell>
                    <TableCell className="hidden text-right font-mono text-[12px] tabular-nums text-muted-foreground md:table-cell">
                      {formatPips(spreadPips(instrument, quote.spread))}
                    </TableCell>
                    <TableCell className="pr-4 text-right">
                      <span
                        className={`inline-flex items-center gap-0.5 font-mono text-[12px] font-medium tabular-nums ${
                          positive ? "text-brand" : "text-loss"
                        }`}
                      >
                        <ChangeIcon
                          className="h-3.5 w-3.5"
                          aria-hidden="true"
                        />
                        {formatSignedPercent(quote.changePct)}
                      </span>
                    </TableCell>
                    <TableCell className="hidden pr-4 text-right sm:table-cell">
                      <Link
                        href={`/dashboard?symbol=${instrument.symbol}`}
                        className="inline-flex items-center rounded-md bg-primary px-2.5 py-1 text-[11px] font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
                      >
                        Trade
                      </Link>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>

        <div className="mt-4 flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <p className="text-[11px] leading-relaxed text-muted-foreground/60">
            Indicative pricing. Not investment advice. Quotes may differ
            slightly from the price at which an order is filled.
          </p>
          <Button asChild variant="ghost" size="sm" className="self-start sm:hidden">
            <Link href="/signup">Open account</Link>
          </Button>
        </div>
      </div>
    </section>
  );
}