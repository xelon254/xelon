import Link from "next/link";
import { ArrowLeft, ShieldCheck, Zap } from "lucide-react";

import { Wordmark } from "@/components/wordmark";
import { ThemeToggle } from "@/components/theme-toggle";
import { MiniCandles } from "@/components/charts/mini-candles";
import { generateCandles } from "@/lib/mock/ohlc";

const candles = generateCandles({
  symbol: "XAUUSD",
  lastPrice: 3378.4,
  count: 42,
  volatility: 0.0011,
  endTime: 1_780_000_000,
});

export function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative flex min-h-screen flex-col lg:grid lg:grid-cols-[1.02fr_1fr]">
      <aside className="dark relative hidden overflow-hidden border-r border-line bg-panel-soft p-10 text-foreground lg:flex lg:flex-col">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 dot-grid opacity-[0.35]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -left-32 top-1/3 h-[420px] w-[420px] rounded-full bg-primary/[0.07] blur-[110px]"
        />

        <div className="relative">
          <Link
            href="/"
            className="inline-flex rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label="Xelon Market home"
          >
            <Wordmark size="md" />
          </Link>
        </div>

        <div className="relative mt-auto max-w-[27rem]">
          <p className="eyebrow mb-4">Forex · Metals · Crypto · Synthetics</p>
          <h1 className="heading-gradient text-[clamp(2rem,2.6vw,2.75rem)] font-semibold leading-[1.05]">
            Trade the world&apos;s markets.
          </h1>
          <p className="mt-4 max-w-sm text-pretty text-sm leading-relaxed text-muted-foreground">
            Zero spreads, leverage up to 1:2000, and instant execution — all
            from one focused workspace built for people who take markets
            seriously.
          </p>

          <div className="mt-8 rounded-xl border border-line bg-panel/80 p-4 shadow-panel">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
                  Gold · XAUUSD
                </p>
                <p className="mt-1 font-mono text-xl font-medium tabular-nums">
                  3,378.40
                </p>
              </div>
              <span className="rounded-full border border-brand/25 bg-brand/10 px-2 py-0.5 font-mono text-xs text-brand tabular-nums">
                +0.42%
              </span>
            </div>
            <div className="mt-3 h-28">
              <MiniCandles candles={candles} animate={false} />
            </div>
            <p className="mt-2 text-[10px] text-muted-foreground/70">
              Indicative pricing — updates live.
            </p>
          </div>

          <div className="mt-6 flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <Zap className="h-3.5 w-3.5 text-brand" aria-hidden="true" />
              Instant execution
            </span>
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck
                className="h-3.5 w-3.5 text-brand"
                aria-hidden="true"
              />
              Client funds held separately
            </span>
          </div>
          <p className="mt-2 text-[10px] text-muted-foreground/60">
            Trading involves risk of loss.
          </p>
        </div>

        <div className="relative pt-10 text-[11px] text-muted-foreground/60">
          © {new Date().getFullYear()} Xelon Market
        </div>
      </aside>

      <main id="main" className="relative flex min-h-screen flex-col">
        <header className="flex items-center justify-between p-5 sm:p-8">
          <Link
            href="/"
            className="rounded-md lg:invisible lg:pointer-events-none"
            aria-label="Xelon Market home"
            tabIndex={-1}
          >
            <Wordmark size="sm" />
          </Link>
          <div className="flex items-center gap-1">
            <ThemeToggle />
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 rounded-md text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Back to site
            </Link>
          </div>
        </header>

        <div className="flex flex-1 items-start justify-center px-5 pb-12 pt-2 sm:items-center sm:px-8 lg:pt-0">
          <div className="w-full max-w-[460px] rounded-2xl border border-line bg-panel p-6 shadow-panel sm:max-w-[500px] sm:p-8">
            {children}
          </div>
        </div>

        <footer className="px-5 pb-6 text-center text-[11px] text-muted-foreground/60 sm:px-8">
          © {new Date().getFullYear()} Xelon Market · Trading involves risk of loss.
        </footer>
      </main>
    </div>
  );
}