"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowLeft,
  ArrowUpFromLine,
  BadgeCheck,
  Coins,
  LayoutDashboard,
  Receipt,
  ShieldCheck,
  Users,
  type LucideIcon,
} from "lucide-react";

import { Wordmark } from "@/components/wordmark";
import { cn } from "@/lib/utils";

type AdminNavItem = {
  label: string;
  icon: LucideIcon;
  href: string;
  exact?: boolean;
};

const items: AdminNavItem[] = [
  { label: "Overview", icon: LayoutDashboard, href: "/admin", exact: true },
  { label: "Deposits", icon: Receipt, href: "/admin/deposits" },
  { label: "Crypto", icon: Coins, href: "/admin/crypto" },
  { label: "Withdrawals", icon: ArrowUpFromLine, href: "/admin/withdrawals" },
  { label: "KYC", icon: BadgeCheck, href: "/admin/kyc" },
  { label: "Users", icon: Users, href: "/admin/users" },
];

export function AdminNav({ email }: { email: string }) {
  const pathname = usePathname();

  return (
    <aside className="w-full shrink-0 lg:w-56">
      <div className="rounded-xl border border-line bg-panel p-3 lg:sticky lg:top-6">
        <div className="flex items-center justify-between gap-2 px-2 pb-3">
          <div className="flex items-center gap-2">
            <span className="grid h-8 w-8 place-items-center rounded-lg border border-primary/25 bg-primary/10 text-brand">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="leading-tight">
              <p className="text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
                Admin
              </p>
              <Wordmark size="sm" showMark={false} />
            </div>
          </div>
        </div>

        <nav
          aria-label="Admin"
          className="flex gap-1 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible lg:pb-0"
        >
          {items.map((item) => {
            const Icon = item.icon;
            const active = item.exact
              ? pathname === item.href
              : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex shrink-0 items-center gap-2.5 rounded-lg px-3 py-2 text-[12.5px] transition-colors",
                  active
                    ? "bg-primary/[0.09] font-bold text-foreground ring-1 ring-inset ring-primary/20"
                    : "text-muted-foreground hover:bg-foreground/[0.035] hover:text-foreground",
                )}
              >
                <Icon
                  className={cn("h-4 w-4", active && "text-brand")}
                  aria-hidden="true"
                />
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="mt-3 border-t border-line pt-3">
          <p className="truncate px-3 pb-2 text-[10px] text-muted-foreground">
            {email}
          </p>
          <Link
            href="/dashboard"
            className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-[12.5px] text-muted-foreground transition-colors hover:bg-foreground/[0.035] hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back to trading site
          </Link>
        </div>
      </div>
    </aside>
  );
}
