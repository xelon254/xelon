"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, BadgeCheck, Gift } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const DISMISSED_KEY = "xelon:landing-bonus-popup-dismissed";
const SHOW_DELAY_MS = 2000;

const perks = [
  "100% bonus on your first approved deposit — added automatically.",
  "50% bonus on later deposits when you choose it before paying.",
  "Bonus credit works for margin and trading but cannot be withdrawn.",
];

export function BonusPopup() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let dismissed = false;
    try {
      dismissed = window.localStorage.getItem(DISMISSED_KEY) === "1";
    } catch {
      dismissed = false;
    }
    if (dismissed) {
      return;
    }
    const timer = window.setTimeout(() => setOpen(true), SHOW_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, []);

  function dismiss() {
    setOpen(false);
    try {
      window.localStorage.setItem(DISMISSED_KEY, "1");
    } catch {
      // Storage unavailable: the popup may return on the next visit.
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setOpen(true);
        } else {
          dismiss();
        }
      }}
    >
      <DialogContent className="overflow-hidden border-gain/30 sm:max-w-md">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-gain/15 blur-3xl"
        />
        <div className="relative">
          <DialogHeader>
            <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-gain/40 bg-gain/[0.08] px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-gain">
              <Gift className="h-3.5 w-3.5" aria-hidden="true" />
              Welcome bonus
            </span>
            <DialogTitle className="pt-2 text-2xl leading-tight">
              Verify now and get a 100% cash bonus on your first deposit
            </DialogTitle>
            <DialogDescription className="pt-1 leading-relaxed">
              Open a live account, verify your identity, and make your first
              deposit to earn a 100% bonus credit. Later deposits can add 50%
              when you opt in.
            </DialogDescription>
          </DialogHeader>

          <ul className="mt-4 space-y-2 rounded-xl border border-line bg-panel-soft p-3.5">
            {perks.map((perk) => (
              <li
                key={perk}
                className="flex items-start gap-2 text-[12px] leading-relaxed text-muted-foreground"
              >
                <BadgeCheck
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand"
                  aria-hidden="true"
                />
                <span>{perk}</span>
              </li>
            ))}
          </ul>

          <DialogFooter className="pt-5">
            <Button type="button" variant="ghost" onClick={dismiss}>
              Not now
            </Button>
            <Button asChild onClick={dismiss}>
              <Link href="/signup">
                Verify now
                <ArrowRight aria-hidden="true" />
              </Link>
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}
