"use client";

import { useEffect } from "react";
import { ChevronRight, ShieldAlert, Target } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAccount } from "@/lib/hooks/use-account";
import { getInstrument } from "@/lib/mock/markets";
import { starterProtectionPrice } from "@/lib/trading/calc";
import {
  closePositionProtectionLinePrompt,
  closePositionProtectionMenu,
  startPositionProtectionPlacement,
  usePositionProtection,
  type PositionProtectionField,
} from "@/lib/trading/position-protection";
import { cn, formatPrice } from "@/lib/utils";

export function PositionProtectionDialog() {
  const { targetPositionId, prompt } = usePositionProtection();
  const { positions } = useAccount();
  const target = targetPositionId
    ? positions.find((position) => position.id === targetPositionId)
    : undefined;
  const promptTarget = prompt
    ? positions.find((position) => position.id === prompt.positionId)
    : undefined;

  useEffect(() => {
    if (targetPositionId && !target) {
      closePositionProtectionMenu();
    }
  }, [targetPositionId, target]);

  useEffect(() => {
    if (prompt && !promptTarget) {
      closePositionProtectionLinePrompt();
    }
  }, [prompt, promptTarget]);

  const instrument = target ? getInstrument(target.symbol) : null;
  const promptInstrument = promptTarget
    ? getInstrument(promptTarget.symbol)
    : null;
  const promptPrice =
    prompt && promptTarget
      ? prompt.field === "takeProfit"
        ? promptTarget.takeProfit
        : promptTarget.stopLoss
      : undefined;

  function choose(field: PositionProtectionField) {
    if (!target || !instrument) {
      return;
    }
    const existing =
      field === "takeProfit" ? target.takeProfit : target.stopLoss;
    const price = starterProtectionPrice(
      target,
      field,
      instrument.pipSize,
      instrument.precision,
      existing,
    );
    startPositionProtectionPlacement({
      positionId: target.id,
      symbol: target.symbol,
      field,
      price,
    });
  }

  function confirmPrompt() {
    if (!prompt || !promptTarget || !promptInstrument) {
      return;
    }
    const existing =
      prompt.field === "takeProfit"
        ? promptTarget.takeProfit
        : promptTarget.stopLoss;
    const price = starterProtectionPrice(
      promptTarget,
      prompt.field,
      promptInstrument.pipSize,
      promptInstrument.precision,
      existing,
    );
    startPositionProtectionPlacement({
      positionId: promptTarget.id,
      symbol: promptTarget.symbol,
      field: prompt.field,
      price,
    });
  }

  const open = Boolean(
    (target && instrument) || (promptTarget && promptInstrument && prompt),
  );
  const promptLabel =
    prompt?.field === "takeProfit" ? "take profit" : "stop loss";

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) {
          return;
        }
        if (prompt) {
          closePositionProtectionLinePrompt();
        } else {
          closePositionProtectionMenu();
        }
      }}
    >
      <DialogContent>
        {prompt && promptTarget && promptInstrument ? (
          <>
            <DialogHeader>
              <DialogTitle>
                Modify {promptTarget.symbol} {promptLabel}?
              </DialogTitle>
              <DialogDescription>
                The line is locked so it cannot move by accident. Confirm to
                unlock it, then drag it to the new price.
              </DialogDescription>
            </DialogHeader>

            <div className="mt-4 rounded-xl border border-line bg-panel-soft/60 px-3.5 py-3">
              <p className="text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
                Current {promptLabel}
              </p>
              <p
                className={cn(
                  "mt-1 font-mono text-[15px] font-bold tabular-nums",
                  prompt.field === "takeProfit"
                    ? "text-[#228B22]"
                    : "text-loss",
                )}
              >
                {promptPrice !== undefined
                  ? formatPrice(promptPrice, promptInstrument.precision)
                  : "Not set"}
              </p>
              <p className="mt-1.5 text-[11px] text-muted-foreground">
                After unlocking, drag the dotted line and release to save. Press
                Esc to cancel.
              </p>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={closePositionProtectionLinePrompt}
              >
                Cancel
              </Button>
              <Button type="button" onClick={confirmPrompt}>
                Modify {promptLabel}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>
                Modify {target?.symbol ?? ""} position
              </DialogTitle>
              <DialogDescription>
                {target
                  ? `${target.side === "buy" ? "Buy" : "Sell"} ${target.lots.toFixed(2)} lots at ${formatPrice(target.openPrice, instrument!.precision)}. Choose a level to place on the chart.`
                  : ""}
              </DialogDescription>
            </DialogHeader>

            {target && instrument ? (
              <div className="mt-4 space-y-2">
                <button
                  type="button"
                  onClick={() => choose("takeProfit")}
                  className="group flex w-full items-center gap-3 rounded-xl border border-line bg-panel-soft/60 px-3.5 py-3 text-left transition-colors hover:border-[#228B22]/70 hover:bg-[#228B22]/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span
                    className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border"
                    style={{
                      borderColor: "rgba(34, 139, 34, 0.45)",
                      backgroundColor: "rgba(34, 139, 34, 0.12)",
                      color: "#228B22",
                    }}
                  >
                    <Target className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] font-bold text-foreground">
                      {target.takeProfit !== undefined
                        ? "Modify take profit"
                        : "Add take profit"}
                    </span>
                    <span className="mt-0.5 block text-[11px] text-muted-foreground">
                      {target.takeProfit !== undefined
                        ? `Current ${formatPrice(target.takeProfit, instrument.precision)} · drag the dotted line to adjust`
                        : "Drag a dotted forest-green line to your target"}
                    </span>
                  </span>
                  <ChevronRight
                    className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground"
                    aria-hidden="true"
                  />
                </button>

                <button
                  type="button"
                  onClick={() => choose("stopLoss")}
                  className="group flex w-full items-center gap-3 rounded-xl border border-line bg-panel-soft/60 px-3.5 py-3 text-left transition-colors hover:border-[#FF0000]/70 hover:bg-[#FF0000]/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span
                    className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border"
                    style={{
                      borderColor: "rgba(255, 0, 0, 0.4)",
                      backgroundColor: "rgba(255, 0, 0, 0.1)",
                      color: "#FF0000",
                    }}
                  >
                    <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] font-bold text-foreground">
                      {target.stopLoss !== undefined
                        ? "Modify stop loss"
                        : "Add stop loss"}
                    </span>
                    <span className="mt-0.5 block text-[11px] text-muted-foreground">
                      {target.stopLoss !== undefined
                        ? `Current ${formatPrice(target.stopLoss, instrument.precision)} · drag the dotted line to adjust`
                        : "Drag a dotted red line to limit your risk"}
                    </span>
                  </span>
                  <ChevronRight
                    className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground"
                    aria-hidden="true"
                  />
                </button>

                <p className={cn("pt-1 text-[11px] text-muted-foreground")}>
                  Release the line to save the level. Press Esc to cancel.
                </p>
              </div>
            ) : null}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={closePositionProtectionMenu}
              >
                Cancel
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
