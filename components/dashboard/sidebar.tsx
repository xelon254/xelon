"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BadgeCheck,
  ChartCandlestick,
  LayoutDashboard,
  Menu,
  Receipt,
  Settings,
  ShieldCheck,
  Wallet,
  type LucideIcon,
} from "lucide-react";

import { Wordmark } from "@/components/wordmark";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { useAccount } from "@/lib/hooks/use-account";
import { useLeverage } from "@/lib/hooks/use-leverage";
import { useMarketData } from "@/lib/hooks/use-market-data";
import { getInstrument } from "@/lib/mock/markets";
import { marginRequired } from "@/lib/trading/calc";
import { cn } from "@/lib/utils";

type NavItem = {
  label: string;
  icon: LucideIcon;
  href: string;
};

const navItems: NavItem[] = [
  { label: "Overview", icon: LayoutDashboard, href: "/dashboard" },
  { label: "Markets", icon: ChartCandlestick, href: "/dashboard/markets" },
  { label: "Wallet", icon: Wallet, href: "/dashboard/wallet" },
  { label: "Verification", icon: BadgeCheck, href: "/dashboard/verification" },
  { label: "History", icon: Receipt, href: "/dashboard/history" },
  { label: "Settings", icon: Settings, href: "/dashboard/settings" },
];

function AccountChip({ email }: { email: string }) {
  const initial = email.charAt(0).toUpperCase() || "D";

  return (
    <div className="mx-3 mt-4 rounded-xl border border-line bg-panel p-3">
      <div className="flex items-center gap-2.5">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-primary/20 bg-primary/10 text-[11px] font-semibold uppercase text-brand">
          {initial}
        </span>
        <div className="min-w-0">
          <p className="truncate text-xs font-semibold">Standard account</p>
          <p className="truncate text-[10px] text-muted-foreground">{email}</p>
        </div>
      </div>
    </div>
  );
}

function SidebarNav({
  onNavigate,
  isAdmin,
}: {
  onNavigate?: () => void;
  isAdmin: boolean;
}) {
  const pathname = usePathname();
  const items: NavItem[] = isAdmin
    ? [
        ...navItems,
        { label: "Admin console", icon: ShieldCheck, href: "/admin" },
      ]
    : navItems;

  return (
    <nav aria-label="Dashboard" className="space-y-1 px-3">
      <p className="eyebrow px-3 pb-2 pt-1">Workspace</p>
      {items.map((item) => {
        const Icon = item.icon;
        const active =
          item.href === "/dashboard"
            ? pathname === "/dashboard"
            : pathname.startsWith(item.href);

        return (
          <Link
            key={item.label}
            href={item.href}
            onClick={onNavigate}
            aria-current={active ? "page" : undefined}
            className={cn(
              "relative flex items-center gap-3 rounded-lg px-3 py-2.5 text-[13px] transition-colors",
              active
                ? "bg-primary/[0.09] font-semibold text-foreground ring-1 ring-inset ring-primary/20"
                : "text-muted-foreground hover:bg-foreground/[0.035] hover:text-foreground",
            )}
          >
            {active ? (
              <span
                aria-hidden="true"
                className="absolute left-0 top-1/2 h-5 w-[2px] -translate-y-1/2 rounded-full bg-primary"
              />
            ) : null}
            <Icon
              className={cn("h-4 w-4 shrink-0", active && "text-brand")}
              aria-hidden="true"
            />
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

function SidebarBody({
  email,
  isAdmin,
  onNavigate,
}: {
  email: string;
  isAdmin: boolean;
  onNavigate?: () => void;
}) {
  const { positions, balance, mode, ready, kycStatus } = useAccount();
  const { quotes } = useMarketData();
  const leverage = useLeverage();
  const usedMargin = positions.reduce((total, position) => {
    const instrument = getInstrument(position.symbol);
    return (
      total +
      marginRequired(
        instrument,
        position.lots,
        position.openPrice,
        leverage,
        quotes,
      )
    );
  }, 0);
  const marginUsedPct =
    balance + usedMargin > 0 ? (usedMargin / (balance + usedMargin)) * 100 : 0;

  return (
    <div className="flex h-full min-h-0 flex-col bg-panel-soft">
      <div className="flex h-16 shrink-0 items-center border-b border-line/70 px-5">
        <Link
          href="/"
          aria-label="Xelon Market home"
          className="rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onClick={onNavigate}
        >
          <Wordmark size="sm" />
        </Link>
      </div>

      <AccountChip email={email} />

      <div className="no-scrollbar mt-5 flex-1 overflow-y-auto pb-4">
        <SidebarNav onNavigate={onNavigate} isAdmin={isAdmin} />

        <div className="mx-3 mt-6">
          <p className="eyebrow px-3 pb-2">Account</p>
          <div className="rounded-xl border border-line bg-panel p-3">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-muted-foreground">Margin used</span>
              <span className="font-mono tabular-nums">
                {marginUsedPct.toFixed(1)}%
              </span>
            </div>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-foreground/[0.06]">
              <div
                className="h-full rounded-full bg-primary/80 transition-[width] duration-500"
                style={{ width: `${Math.min(100, marginUsedPct)}%` }}
              />
            </div>
            <p className="mt-2 text-[10px] text-muted-foreground">
              {mode === "live" ? "Live account · USD" : "Practice account · USD"}
            </p>
            {mode === "live" ? (
              <div className="mt-2.5 flex items-center justify-between border-t border-line/70 pt-2.5">
                <span className="text-[11px] text-muted-foreground">
                  Verification
                </span>
                <Link
                  href="/dashboard/verification"
                  onClick={onNavigate}
                  aria-label="Open identity verification"
                  className="rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Badge
                    variant={
                      !ready
                        ? "outline"
                        : kycStatus === "approved"
                          ? "success"
                          : kycStatus === "pending"
                            ? "warning"
                            : kycStatus === "rejected"
                              ? "destructive"
                              : "outline"
                    }
                    className="px-1.5 py-0 text-[9px] leading-4"
                  >
                    {!ready
                      ? "Loading…"
                      : kycStatus === "approved"
                        ? "Verified"
                        : kycStatus === "pending"
                          ? "Under review"
                          : kycStatus === "rejected"
                            ? "Action needed"
                            : "Required"}
                  </Badge>
                </Link>
              </div>
            ) : null}
          </div>
        </div>
      </div>

      <div className="shrink-0 border-t border-line/70 p-3">
        <div className="flex items-center gap-2 rounded-lg border border-primary/15 bg-primary/[0.06] px-3 py-2.5">
          <Badge variant="success" className="px-1.5 text-[9px]">
            {mode === "live" ? "Live" : "Practice"}
          </Badge>
          <p className="text-[10px] leading-tight text-muted-foreground">
            {mode === "live" ? "Server-side execution" : "Virtual funds"}
          </p>
        </div>
      </div>
    </div>
  );
}

export function Sidebar({
  email,
  isAdmin,
}: {
  email: string;
  isAdmin: boolean;
}) {
  return (
    <aside className="fixed bottom-0 left-0 top-0 z-30 hidden w-64 border-r border-line/70 lg:block">
      <SidebarBody email={email} isAdmin={isAdmin} />
    </aside>
  );
}

export function MobileSidebar({
  email,
  isAdmin,
}: {
  email: string;
  isAdmin: boolean;
}) {
  const [open, setOpen] = useState(false);

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="lg:hidden"
          aria-label="Open dashboard navigation"
        >
          <Menu />
        </Button>
      </SheetTrigger>
      <SheetContent side="left" className="w-[17rem] p-0">
        <SheetHeader className="sr-only">
          <SheetTitle>Dashboard navigation</SheetTitle>
          <SheetDescription>Navigate the Xelon Market workspace.</SheetDescription>
        </SheetHeader>
        <SidebarBody
          email={email}
          isAdmin={isAdmin}
          onNavigate={() => setOpen(false)}
        />
      </SheetContent>
    </Sheet>
  );
}