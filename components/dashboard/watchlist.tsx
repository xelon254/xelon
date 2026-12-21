"use client";

import { ArrowDownRight, ArrowUpRight, SearchX, Star } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { InstrumentIcon } from "@/components/instrument-icon";
import { SpreadBadge } from "@/components/spread-badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { useAccount } from "@/lib/hooks/use-account";
import type { Quotes } from "@/lib/services/types";
import { getInstrument, watchlistSymbols } from "@/lib/mock/markets";
import { cn, formatPrice, formatSignedPercent } from "@/lib/utils";

type WatchlistProps = {
  quotes: Quotes;
  selectedSymbol: string;
  onSelect: (symbol: string) => void;
  query: string;
  onClearQuery: () => void;
};

export function Watchlist({
  quotes,
  selectedSymbol,
  onSelect,
  query,
  onClearQuery,
}: WatchlistProps) {
  const { favorites, toggleFavorite } = useAccount();
  const normalized = query.trim().toLowerCase();

  const visible = watchlistSymbols
    .map((symbol) => ({ symbol, instrument: getInstrument(symbol) }))
    .filter(
      ({ symbol, instrument }) =>
        !normalized ||
        symbol.toLowerCase().includes(normalized) ||
        instrument.name.toLowerCase().includes(normalized),
    );

  return (
    <Card className="flex h-full flex-col overflow-hidden">
      <CardHeader className="flex-row items-start justify-between space-y-0 pb-4">
        <div className="space-y-1">
          <CardTitle>Watchlist</CardTitle>
          <CardDescription className="text-xs">
            {query
              ? `${visible.length} result${visible.length === 1 ? "" : "s"} for “${query}”`
              : "Click a market to load the chart"}
          </CardDescription>
        </div>
      </CardHeader>

      <CardContent className="flex-1 px-0 pb-0">
        {visible.length === 0 ? (
          <div className="border-t border-line/60">
            <EmptyState
              icon={SearchX}
              title="No instruments found"
              description={`Nothing matches “${query}”. Try a symbol like EURUSD or a name like Gold.`}
              action={
                <Button type="button" variant="outline" size="sm" onClick={onClearQuery}>
                  Clear search
                </Button>
              }
            />
          </div>
        ) : (
          <div className="max-h-[26rem] divide-y divide-line/60 overflow-y-auto border-t border-line/60">
            {visible.map(({ symbol, instrument }) => {
              const quote = quotes[symbol];
              if (!quote) {
                return null;
              }
              const selected = selectedSymbol === symbol;
              const positive = quote.changePct >= 0;
              const ChangeIcon = positive ? ArrowUpRight : ArrowDownRight;
              const favorite = Boolean(favorites[symbol]);

              return (
                <div
                  key={symbol}
                  className={cn(
                    "flex items-center border-l-2 transition-colors",
                    selected
                      ? "border-primary bg-primary/[0.045]"
                      : "border-transparent hover:bg-foreground/[0.025]",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => onSelect(symbol)}
                    aria-pressed={selected}
                    className="flex min-w-0 flex-1 items-center gap-3 px-3 py-3 text-left pl-3 sm:pl-5"
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        "grid h-8 w-8 shrink-0 place-items-center rounded-lg border",
                        selected
                          ? "border-primary/30 bg-primary/10"
                          : "border-line bg-foreground/[0.03]",
                      )}
                    >
                      <InstrumentIcon
                        symbol={symbol}
                        category={instrument.category}
                        size={20}
                      />
                    </span>

                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="text-[13px] font-medium">{symbol}</span>
                        {selected ? (
                          <span className="text-[9px] uppercase tracking-wide text-brand">
                            Selected
                          </span>
                        ) : null}
                      </span>
                      <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
                        {instrument.name}
                      </span>
                    </span>

                    <span className="text-right">
                      <span className="block font-mono text-[13px] tabular-nums text-foreground/90">
                        {formatPrice(quote.bid, instrument.precision)}
                      </span>
                      <span className="mt-0.5 flex items-center justify-end gap-1">
                        <SpreadBadge
                          instrument={instrument}
                          spread={quote.spread}
                          className="px-1 py-0 text-[9px]"
                        />
                        <span
                          className={cn(
                            "flex items-center gap-0.5 font-mono text-[10px] tabular-nums",
                            positive ? "text-brand" : "text-loss",
                          )}
                        >
                          <ChangeIcon className="h-3 w-3" aria-hidden="true" />
                          {formatSignedPercent(quote.changePct)}
                        </span>
                      </span>
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => toggleFavorite(symbol)}
                    aria-label={`${favorite ? "Remove" : "Add"} ${symbol} ${favorite ? "from" : "to"} favorites`}
                    aria-pressed={favorite}
                    className="mr-2 grid h-8 w-8 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/[0.05] hover:text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <Star
                      className={cn("h-3.5 w-3.5", favorite && "fill-primary text-brand")}
                      aria-hidden="true"
                    />
                  </button>
                </div>
              );
            })}
          </div>
        )}

        <div className="flex items-center justify-between border-t border-line/60 px-5 py-3">
          <span className="flex items-center gap-1.5 text-[10px] text-muted-foreground/70">
            <span className="h-1 w-1 animate-pulse-dot rounded-full bg-primary" />
            Prices update continuously
          </span>
          <span className="text-[10px] text-muted-foreground/60">
            FX, metals, crypto &amp; synthetics
          </span>
        </div>
      </CardContent>
    </Card>
  );
}