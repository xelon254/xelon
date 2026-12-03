import Link from "next/link";

import { Wordmark } from "@/components/wordmark";
import { Badge } from "@/components/ui/badge";

const platformLinks = [
  { label: "Markets", href: "/#markets" },
  { label: "Platforms", href: "/#platforms" },
  { label: "Dashboard", href: "/dashboard" },
];

const companyLinks = [
  { label: "About", href: "/#about" },
  { label: "Risk disclosure", href: "/#risk" },
  { label: "Terms", href: "/legal/terms" },
  { label: "Privacy", href: "/legal/privacy" },
  { label: "Contact", href: "/legal/contact" },
  { label: "Log in", href: "/login" },
];

export function SiteFooter() {
  const year = new Date().getFullYear();

  return (
    <footer
      id="about"
      className="scroll-mt-20 border-t border-line/60 bg-panel-soft/40"
    >
      <div className="container py-14">
        <div className="grid gap-10 lg:grid-cols-[1.15fr_1fr]">
          <div>
            <Link
              href="/"
              aria-label="Xelon Market home"
              className="inline-flex rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Wordmark />
            </Link>
            <p className="mt-4 max-w-xs text-pretty text-sm leading-relaxed text-muted-foreground">
              One focused workspace for forex, metals, crypto, and synthetic
              indices — zero spreads, flexible leverage, and instant execution.
            </p>
            <Badge variant="outline" className="mt-5">
              Multi-asset trading
            </Badge>
          </div>

          <div className="grid grid-cols-2 gap-8 sm:grid-cols-3">
            <div>
              <p className="text-xs font-medium text-foreground">Platform</p>
              <ul className="mt-4 space-y-2.5">
                {platformLinks.map((link) => (
                  <li key={link.label}>
                    <Link
                      href={link.href}
                      className="text-[13px] text-muted-foreground transition-colors hover:text-foreground"
                    >
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <p className="text-xs font-medium text-foreground">Company</p>
              <ul className="mt-4 space-y-2.5">
                {companyLinks.map((link) => (
                  <li key={link.label}>
                    <Link
                      href={link.href}
                      className="text-[13px] text-muted-foreground transition-colors hover:text-foreground"
                    >
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>

            <div className="col-span-2 sm:col-span-1">
              <p className="text-xs font-medium text-foreground">Get started</p>
              <p className="mt-4 text-[13px] leading-relaxed text-muted-foreground">
                Open your account in under a minute.
              </p>
              <Link
                href="/signup"
                className="mt-4 inline-flex rounded-md text-[13px] font-medium text-brand transition-colors hover:text-brand/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Open an account →
              </Link>
            </div>
          </div>
        </div>

        <div
          id="risk"
          className="mt-12 scroll-mt-20 rounded-xl border border-line bg-panel p-5 sm:p-6"
        >
          <p className="text-xs font-semibold text-foreground">
            Risk disclosure
          </p>
          <p className="mt-2.5 max-w-4xl text-[11px] leading-relaxed text-muted-foreground">
            Trading forex and CFDs on margin carries a high level of risk and
            may not be suitable for all investors. Leverage can magnify both
            gains and losses, and you could lose more than your initial
            investment. Past performance is not indicative of future results.
            Only trade with money you can afford to lose.
          </p>
          <p className="mt-2.5 max-w-4xl text-[11px] leading-relaxed text-muted-foreground">
            Xelon Market provides execution on a best-effort basis and does not
            guarantee that any order will be filled at the price shown. Quotes
            may be delayed or unavailable during fast markets. You are
            responsible for managing leverage, margin, and stop-loss levels on
            every position.
          </p>
        </div>

        <div className="mt-8 flex flex-col justify-between gap-3 border-t border-line/60 pt-6 text-[11px] text-muted-foreground/60 sm:flex-row sm:items-center">
          <p>© {year} Xelon Market. All rights reserved.</p>
          <p>Trading involves risk of loss.</p>
        </div>
      </div>
    </footer>
  );
}