"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowDownRight,
  ArrowUpRight,
  CalendarClock,
  Newspaper,
  Search,
  SearchX,
} from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { InstrumentIcon } from "@/components/instrument-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useEconomicCalendar } from "@/lib/hooks/use-economic-calendar";
import { useMarketData } from "@/lib/hooks/use-market-data";
import { useMarketNews } from "@/lib/hooks/use-market-news";
import { instruments, type MarketCategory } from "@/lib/mock/markets";
import { cn, formatPrice, formatSignedPercent } from "@/lib/utils";

type Filter = "All" | MarketCategory;

const filters: Filter[] = ["All", "Forex", "Metals", "Crypto", "Synthetics"];

const impactTone: Record<string, string> = {
  High: "border-loss/30 bg-loss/10 text-loss",
  Medium: "border-primary/30 bg-primary/10 text-brand",
  Low: "border-line bg-panel-soft text-muted-foreground",
};

export function MarketsView() {
  const { quotes, mode } = useMarketData();
  const router = useRouter();
  const searchParams = useSearchParams();
  const urlQuery = searchParams.get("q") ?? "";
  const [search, setSearch] = useState(urlQuery);
  const [filter, setFilter] = useState<Filter>("All");
  const news = useMarketNews();
  const calendar = useEconomicCalendar();

  useEffect(() => {
    setSearch(urlQuery);
  }, [urlQuery]);

  function updateQuery(value: string) {
    setSearch(value);
    const params = new URLSearchParams(searchParams.toString());
    if (value.trim()) {
      params.set("q", value.trim());
    } else {
      params.delete("q");
    }
    const suffix = params.toString();
    router.replace(suffix ? `/dashboard/markets?${suffix}` : "/dashboard/markets", {
      scroll: false,
    });
  }

  const normalized = search.trim().toLowerCase();
  const visible = instruments.filter((instrument) => {
    const matchesFilter = filter === "All" || instrument.category === filter;
    const matchesSearch =
      !normalized ||
      instrument.symbol.toLowerCase().includes(normalized) ||
      instrument.name.toLowerCase().includes(normalized);
    return matchesFilter && matchesSearch;
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Markets</p>
          <h1 className="mt-1.5 text-2xl font-semibold tracking-tight sm:text-[28px]">
            All markets
          </h1>
          <p className="mt-1 text-[13px] text-muted-foreground">
            Forex, metals, crypto and synthetics.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-semibold leading-5",
              mode === "live"
                ? "border-gain/60 bg-gain/10 text-gain shadow-[0_0_0_1px_hsl(var(--gain)/0.25),0_0_18px_hsl(var(--gain)/0.4)]"
                : "border-line bg-panel text-muted-foreground",
            )}
          >
            <span
              className={cn(
                "h-1.5 w-1.5 animate-pulse-dot rounded-full",
                mode === "live"
                  ? "bg-gain shadow-[0_0_8px_hsl(var(--gain)/0.9)]"
                  : "bg-muted-foreground",
              )}
            />
            {mode === "live" ? "Live feed" : "Practice feed"}
          </span>
        </div>
      </div>

      <Card className="overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-line/70 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full sm:max-w-xs">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              type="search"
              value={search}
              onChange={(event) => updateQuery(event.target.value)}
              placeholder="Search symbol or name"
              aria-label="Search instruments"
              className="h-9 rounded-lg bg-panel-soft pl-9 text-[13px]"
            />
          </div>
          <div
            className="flex flex-wrap items-center gap-1 rounded-lg border border-line bg-panel-soft p-0.5"
            role="group"
            aria-label="Filter by category"
          >
            {filters.map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => setFilter(item)}
                aria-pressed={filter === item}
                className={cn(
                  "rounded-md px-3 py-1.5 text-[11px] font-semibold transition-colors",
                  filter === item
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {item}
              </button>
            ))}
          </div>
        </div>

        {visible.length === 0 ? (
          <EmptyState
            icon={SearchX}
            title="No instruments found"
            description={
              search
                ? `Nothing matches “${search}” in ${filter === "All" ? "all markets" : filter}.`
                : "There are no instruments in this category."
            }
            action={
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setFilter("All");
                  updateQuery("");
                }}
              >
                Reset filters
              </Button>
            }
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="pl-4">Instrument</TableHead>
                <TableHead className="text-right">Bid</TableHead>
                <TableHead className="hidden text-right sm:table-cell">
                  Ask
                </TableHead>
                <TableHead className="text-right">24h</TableHead>
                <TableHead className="pr-4 text-right">Trade</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((instrument) => {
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
                          <p className="text-[13px] font-semibold leading-tight">
                            {instrument.symbol}
                          </p>
                          <p className="mt-0.5 max-w-[11rem] truncate text-[11px] text-muted-foreground">
                            {instrument.name}
                          </p>
                        </div>
                        <Badge variant="outline" className="hidden text-[9px] lg:inline-flex">
                          {instrument.category}
                        </Badge>
                      </div>
                    </TableCell>
                    <TableCell className="text-right font-mono text-[13px] font-semibold tabular-nums text-foreground">
                      {formatPrice(quote.bid, instrument.precision)}
                    </TableCell>
                    <TableCell className="hidden text-right font-mono text-[13px] tabular-nums text-muted-foreground sm:table-cell">
                      {formatPrice(quote.ask, instrument.precision)}
                    </TableCell>
                    <TableCell className="text-right">
                      <span
                        className={cn(
                          "inline-flex items-center gap-0.5 font-mono text-[12px] font-semibold tabular-nums",
                          positive ? "text-gain" : "text-loss",
                        )}
                      >
                        <ChangeIcon className="h-3.5 w-3.5" aria-hidden="true" />
                        {formatSignedPercent(quote.changePct)}
                      </span>
                    </TableCell>
                    <TableCell className="pr-4 text-right">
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
        )}
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-line/70 px-5 py-4">
            <div className="flex items-center gap-2">
              <Newspaper className="h-4 w-4 text-brand" aria-hidden="true" />
              <p className="text-sm font-semibold">Market news</p>
            </div>
            <Badge variant="outline" className="text-[9px]">
              {news.live ? "Live" : "Headlines"}
            </Badge>
          </div>
          <ul className="divide-y divide-line/60">
            {news.items.slice(0, 3).map((item) => (
              <li key={item.title} className="px-5 py-3.5">
                {item.link !== "#" ? (
                  <a
                    href={item.link}
                    target="_blank"
                    rel="noreferrer"
                    className="text-[13px] font-semibold transition-colors hover:text-brand"
                  >
                    {item.title}
                  </a>
                ) : (
                  <p className="text-[13px] font-semibold">{item.title}</p>
                )}
                <p className="mt-0.5 text-[10px] text-muted-foreground">
                  {item.published}
                </p>
              </li>
            ))}
          </ul>
        </Card>

        <Card className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-line/70 px-5 py-4">
            <div className="flex items-center gap-2">
              <CalendarClock className="h-4 w-4 text-brand" aria-hidden="true" />
              <p className="text-sm font-semibold">This week</p>
            </div>
            <Badge variant="outline" className="text-[9px]">
              {calendar.live ? "Live" : "Schedule"}
            </Badge>
          </div>
          <ul className="divide-y divide-line/60">
            {calendar.events.slice(0, 5).map((event) => (
              <li
                key={`${event.title}-${event.date}`}
                className="flex items-center gap-3 px-5 py-3"
              >
                <div className="w-11 shrink-0 text-center">
                  <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
                    {new Date(event.date).toLocaleDateString("en-US", {
                      weekday: "short",
                    })}
                  </p>
                  <p className="font-mono text-[11px] tabular-nums">
                    {new Date(event.date).toLocaleTimeString("en-US", {
                      hour: "2-digit",
                      minute: "2-digit",
                      hour12: false,
                    })}
                  </p>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[12px] font-semibold">{event.title}</p>
                  <p className="text-[10px] text-muted-foreground">
                    {event.country} · f/c {event.forecast} · prev {event.previous}
                  </p>
                </div>
                <span
                  className={cn(
                    "rounded-full border px-2 py-0.5 text-[9px] font-semibold",
                    impactTone[event.impact],
                  )}
                >
                  {event.impact}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <p className="px-1 text-[10px] text-muted-foreground">
        Headlines and calendar entries may be delayed or unavailable. Indicative
        data.
      </p>
    </div>
  );
}