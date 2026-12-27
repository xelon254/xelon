import Image from "next/image";
import Link from "next/link";
import {
  ArrowRight,
  BadgeCheck,
  ChartCandlestick,
  Gauge,
} from "lucide-react";

import { Button } from "@/components/ui/button";

const proofPoints = [
  {
    icon: ChartCandlestick,
    label: "Markets across 4 asset classes",
  },
  { icon: Gauge, label: "Leverage 1:1 to 1:Unlimited" },
  { icon: BadgeCheck, label: "Live streaming pricing" },
];

export function Hero() {
  return (
    <section className="relative overflow-hidden">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 dot-grid opacity-[0.28]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-48 left-1/2 h-[560px] w-[900px] -translate-x-1/2 rounded-full bg-primary/[0.06] blur-[120px]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/25 to-transparent"
      />

      <div className="container relative py-16 sm:py-24 lg:py-32">
        <div className="grid items-center gap-16 lg:grid-cols-[1.04fr_0.96fr] lg:gap-12">
          <div className="max-w-[38rem]">
            <div className="inline-flex items-center gap-2 rounded-full border border-gain/50 bg-gain/[0.06] px-3 py-1.5 text-[11px] font-semibold text-foreground shadow-[0_0_16px_hsl(var(--gain)/0.25)]">
              <span className="relative flex h-1.5 w-1.5">
                <span className="absolute inline-flex h-full w-full animate-pulse-dot rounded-full bg-gain shadow-[0_0_8px_hsl(var(--gain)/0.9)]" />
                <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-gain" />
              </span>
              Forex · Metals · Crypto · Synthetics
              <span className="ml-1 rounded-full border border-gain/50 bg-gain/10 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-gain">
                Live
              </span>
            </div>

            <h1 className="mt-6 text-[2.75rem] font-semibold leading-[0.98] sm:text-[3.75rem] lg:text-[4.75rem]">
              <span className="heading-gradient block">Trade the</span>
              <span className="heading-gradient relative inline-block">
                world&apos;s markets
                <span className="text-brand">.</span>
                <span
                  aria-hidden="true"
                  className="absolute -bottom-1 left-0 h-[3px] w-full rounded-full bg-gradient-to-r from-primary/80 via-primary/40 to-transparent"
                />
              </span>
            </h1>

            <p className="mt-7 max-w-lg text-pretty text-[15px] leading-relaxed text-muted-foreground sm:text-base">
              One focused workspace for forex, metals, crypto, and synthetic
              indices. Choose your own leverage up to 1:Unlimited and track
              everything on a live watchlist and a clean trade ticket — built for
              people who take markets seriously.
            </p>

            <div className="mt-9 flex flex-col gap-3 sm:flex-row">
              <Button asChild size="lg" className="group px-6 py-3">
                <Link href="/signup">
                  Create account
                  <ArrowRight
                    className="transition-transform group-hover:translate-x-0.5"
                    aria-hidden="true"
                  />
                </Link>
              </Button>
              <Button asChild size="lg" variant="outline" className="px-6 py-3">
                <Link href="/signup?plan=practice">Try practice account</Link>
              </Button>
            </div>

            <p className="mt-4 text-[11px] text-muted-foreground">
              No deposit required · Choose leverage 1:1 to 1:Unlimited
            </p>

            <ul className="mt-9 flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-line/70 pt-6">
              {proofPoints.map(({ icon: Icon, label }) => (
                <li
                  key={label}
                  className="flex items-center gap-2 text-xs text-muted-foreground"
                >
                  <Icon className="h-3.5 w-3.5 text-brand" aria-hidden="true" />
                  {label}
                </li>
              ))}
            </ul>
          </div>

          <div className="relative mx-auto w-full max-w-[600px] lg:scale-[1.03]">
            <div
              aria-hidden="true"
              className="absolute -inset-8 rounded-[2.5rem] bg-primary/[0.07] blur-3xl"
            />
            <div className="relative overflow-hidden rounded-2xl border border-line/80 bg-panel shadow-float">
              <Image
                src="/brand/xelon-market-hero.jpg"
                alt="Xelon Market — trade, invest, grow"
                width={1600}
                height={900}
                priority
                sizes="(min-width: 1024px) 600px, 100vw"
                className="h-auto w-full"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 rounded-2xl ring-1 ring-inset ring-primary/20"
              />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}