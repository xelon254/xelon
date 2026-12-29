"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowDownRight, ArrowUpRight, Receipt } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { useAccount } from "@/lib/hooks/use-account";
import { getInstrument } from "@/lib/mock/markets";
import { cn, formatMoney, formatPrice } from "@/lib/utils";

type SortKey = "date" | "symbol" | "pnl";

const sortLabels: Record<SortKey, string> = {
  date: "Newest",
  symbol: "Symbol",
  pnl: "P/L",
};

export function HistoryView() {
  const { closedPositions } = useAccount();
  const [sort, setSort] = useState<SortKey>("date");

  const rows = useMemo(() => {
    const copy = [...closedPositions];
    if (sort === "symbol") {
      copy.sort((a, b) => a.symbol.localeCompare(b.symbol));
    } else if (sort === "pnl") {
      copy.sort((a, b) => b.realizedPnl - a.realizedPnl);
    } else {
      copy.sort((a, b) => b.closedAt - a.closedAt);
    }
    return copy;
  }, [closedPositions, sort]);

  const totalPnl = closedPositions.reduce(
    (total, position) => total + position.realizedPnl,
    0,
  );
  const wins = closedPositions.filter((position) => position.realizedPnl > 0).length;
  const winRate =
    closedPositions.length === 0 ? 0 : (wins / closedPositions.length) * 100;

  return (
    <div className="space-y-5">
      <div>
        <p className="eyebrow">History</p>
        <h1 className="mt-1.5 text-2xl font-bold tracking-tight sm:text-[28px]">
          Closed trades
        </h1>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Card className="p-4">
          <p className="text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
            Closed trades
          </p>
          <p className="mt-1.5 font-mono text-xl font-bold tabular-nums">
            {closedPositions.length}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
            Realized P/L
          </p>
          <p
            className={cn(
              "mt-1.5 font-mono text-xl font-bold tabular-nums",
              totalPnl >= 0 ? "text-profit" : "text-loss",
            )}
          >
            {formatMoney(totalPnl)}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
            Win rate
          </p>
          <p className="mt-1.5 font-mono text-xl font-bold tabular-nums">
            {winRate.toFixed(0)}%
          </p>
        </Card>
      </div>

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line/70 px-5 py-4">
          <p className="text-sm font-bold">Trade log</p>
          <div
            className="flex items-center gap-1 rounded-lg border border-line bg-panel-soft p-0.5"
            role="group"
            aria-label="Sort trades"
          >
            {(Object.keys(sortLabels) as SortKey[]).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setSort(key)}
                aria-pressed={sort === key}
                className={cn(
                  "rounded-md px-2.5 py-1 text-[11px] transition-colors",
                  sort === key
                    ? "bg-accent text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {sortLabels[key]}
              </button>
            ))}
          </div>
        </div>

        {rows.length === 0 ? (
          <EmptyState
            icon={Receipt}
            title="No closed trades yet"
            description="Closed trades will appear here."
            action={
              <Link
                href="/dashboard"
                className="inline-flex h-8 items-center rounded-md border border-line px-3 text-xs font-bold text-foreground transition-colors hover:bg-accent/60"
              >
                Back to terminal
              </Link>
            }
          />
        ) : (
          <ul className="divide-y divide-line/60">
            {rows.map((position) => {
              const instrument = getInstrument(position.symbol);
              const positive = position.realizedPnl >= 0;
              const Icon = positive ? ArrowUpRight : ArrowDownRight;
              return (
                <li
                  key={position.id}
                  className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5"
                >
                  <Badge
                    variant={position.side === "buy" ? "success" : "destructive"}
                    className="px-1.5 uppercase"
                  >
                    {position.side}
                  </Badge>
                  {position.reason === "margin_call" ? (
                    <Badge variant="destructive">Margin call</Badge>
                  ) : position.reason === "stop_out" ? (
                    <Badge variant="warning">Stop-out</Badge>
                  ) : null}
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] font-bold">
                      {position.symbol}{" "}
                      <span className="font-mono text-[10px] font-bold text-muted-foreground">
                        {position.lots.toFixed(2)} lots
                      </span>
                    </p>
                    <p className="mt-0.5 font-mono text-[10px] tabular-nums text-muted-foreground">
                      {formatPrice(position.openPrice, instrument.precision)} →{" "}
                      {formatPrice(position.closePrice, instrument.precision)} ·{" "}
                      {new Intl.DateTimeFormat("en-US", {
                        dateStyle: "medium",
                        timeStyle: "short",
                      }).format(position.closedAt)}
                    </p>
                  </div>
                  <span
                    className={cn(
                      "inline-flex items-center gap-0.5 font-mono text-[13px] font-bold tabular-nums",
                      positive ? "text-profit" : "text-loss",
                    )}
                  >
                    <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                    {formatMoney(position.realizedPnl)}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}