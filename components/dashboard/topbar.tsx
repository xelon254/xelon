"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeftRight,
  Bell,
  ChevronDown,
  LogOut,
  Search,
  Settings,
  ShieldCheck,
} from "lucide-react";
import { toast } from "sonner";

import { Wordmark } from "@/components/wordmark";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { useAccount } from "@/lib/hooks/use-account";
import { useNotifications } from "@/lib/hooks/use-notifications";
import { setMode } from "@/lib/services/mode";
import { ModeToggle } from "./mode-toggle";
import { MobileSidebar } from "./sidebar";
import { NotificationsPanel } from "./notifications-panel";

function comingSoon() {
  toast.info("Coming soon", {
    description: "This section isn't included in the current build.",
  });
}

export function Topbar({
  email,
  isAdmin,
}: {
  email: string;
  isAdmin: boolean;
}) {
  const initial = email.charAt(0).toUpperCase() || "D";
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { mode } = useAccount();
  const { unread } = useNotifications();
  const query = searchParams.get("q") ?? "";
  const [search, setSearch] = useState(query);
  const [notificationsOpen, setNotificationsOpen] = useState(false);

  useEffect(() => {
    setSearch(query);
  }, [query]);

  function commitSearch(value: string) {
    const onMarkets = pathname === "/dashboard/markets";
    const params = new URLSearchParams();
    const symbol = searchParams.get("symbol");
    if (pathname === "/dashboard" && symbol) {
      params.set("symbol", symbol);
    }
    if (value.trim()) {
      params.set("q", value.trim());
    }
    const base = onMarkets ? "/dashboard/markets" : "/dashboard";
    const suffix = params.toString();
    router.replace(suffix ? `${base}?${suffix}` : base, {
      scroll: false,
    });
  }

  function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    commitSearch(search);
  }

  return (
    <div className="sticky top-0 z-30 flex h-16 items-center gap-2 border-b border-line/70 bg-background/85 px-3 backdrop-blur-xl sm:gap-3 sm:px-6 lg:px-8">
      <MobileSidebar email={email} isAdmin={isAdmin} />

      <Link
        href="/"
        aria-label="Xelon Market home"
        className="rounded-md lg:hidden"
      >
        <Wordmark size="sm" showMark={false} />
      </Link>

      <form
        onSubmit={handleSearch}
        role="search"
        className="relative hidden w-full max-w-sm md:block"
      >
        <Search
          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          type="search"
          placeholder="Search markets…"
          aria-label="Search markets"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            commitSearch(event.target.value);
          }}
          className="h-9 rounded-lg bg-panel pl-9 pr-14 text-[13px]"
        />
        <kbd className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 rounded border border-line bg-panel-soft px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
          ⌘K
        </kbd>
      </form>

      <div className="ml-auto flex items-center gap-1 sm:gap-1.5">
        <ModeToggle className="mr-1 hidden md:flex" />

        <ThemeToggle />

        <Button
          variant="ghost"
          size="icon"
          className="relative"
          aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`}
          onClick={() => setNotificationsOpen(true)}
        >
          <Bell />
          {unread > 0 ? (
            <span className="absolute right-1.5 top-1.5 grid h-4 min-w-4 place-items-center rounded-full bg-primary px-1 font-mono text-[9px] font-semibold leading-none text-primary-foreground ring-2 ring-background">
              {unread}
            </span>
          ) : null}
        </Button>

        <NotificationsPanel
          open={notificationsOpen}
          onOpenChange={setNotificationsOpen}
        />

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="flex h-9 items-center gap-1.5 rounded-full border border-line bg-foreground/[0.03] py-1 pl-1 pr-1.5 text-xs transition-colors hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:pr-2.5"
              aria-label="Account menu"
            >
              <span className="grid h-7 w-7 place-items-center rounded-full bg-primary/15 text-[11px] font-semibold uppercase text-brand">
                {initial}
              </span>
              <ChevronDown
                className="hidden h-3 w-3 text-muted-foreground sm:block"
                aria-hidden="true"
              />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            <DropdownMenuLabel className="space-y-0.5">
              <p className="truncate text-[13px] font-semibold text-foreground">
                {email}
              </p>
              <p className="text-[10px] font-semibold text-muted-foreground">
                Standard account
              </p>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() => setMode(mode === "live" ? "demo" : "live")}
            >
              <ArrowLeftRight aria-hidden="true" />
              {mode === "live" ? "Switch to practice" : "Switch to live"}
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href="/dashboard/settings">
                <Settings aria-hidden="true" />
                Account settings
              </Link>
            </DropdownMenuItem>
            {isAdmin ? (
              <DropdownMenuItem asChild>
                <Link href="/admin">
                  <ShieldCheck aria-hidden="true" />
                  Admin console
                </Link>
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem onSelect={comingSoon}>
              <ShieldCheck aria-hidden="true" />
              Security &amp; sessions
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <form action="/auth/signout" method="post">
              <DropdownMenuItem asChild>
                <button
                  type="submit"
                  className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-loss outline-none transition-colors hover:bg-loss/10 focus:bg-loss/10"
                >
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                  Sign out
                </button>
              </DropdownMenuItem>
            </form>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}