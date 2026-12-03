"use client";

import { useState } from "react";
import { Clock4, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { EmptyState } from "@/components/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { useAccount } from "@/lib/hooks/use-account";
import { useExecution } from "@/lib/hooks/use-execution";
import { getInstrument } from "@/lib/mock/markets";
import {
  isStopLimitType,
  pendingOrderLabel,
  pendingOrderSide,
} from "@/lib/trading/orders";
import type { PendingOrder } from "@/lib/trading/types";
import { formatPrice } from "@/lib/utils";

function PendingOrderRow({
  order,
  onCancel,
}: {
  order: PendingOrder;
  onCancel: (order: PendingOrder) => void;
}) {
  const instrument = getInstrument(order.symbol);
  const side = pendingOrderSide(order.type);
  const label = pendingOrderLabel(order.type);

  return (
    <div className="flex items-center justify-between gap-3 border-b border-line/60 px-4 py-3 last:border-b-0 sm:px-5">
      <div className="flex min-w-0 items-center gap-2.5">
        <Badge
          variant={side === "buy" ? "success" : "destructive"}
          className="px-1.5 uppercase"
        >
          {side}
        </Badge>
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-1.5 text-[13px] font-medium">
            {order.symbol}
            <span className="font-mono text-[10px] font-normal text-muted-foreground">
              {order.lots.toFixed(2)} lots
            </span>
            <span className="rounded border border-[#A78BFA]/40 px-1 text-[9px] uppercase tracking-wide text-[#A78BFA]">
              {label}
            </span>
          </p>
          <p className="mt-0.5 font-mono text-[10px] tabular-nums text-muted-foreground">
            Trigger {formatPrice(order.triggerPrice, instrument.precision)}
            {isStopLimitType(order.type) && order.limitPrice !== undefined
              ? ` · Limit ${formatPrice(order.limitPrice, instrument.precision)}`
              : ""}
            {order.stopLoss !== undefined
              ? ` · SL ${formatPrice(order.stopLoss, instrument.precision)}`
              : ""}
            {order.takeProfit !== undefined
              ? ` · TP ${formatPrice(order.takeProfit, instrument.precision)}`
              : ""}
          </p>
        </div>
      </div>

      <Button
        type="button"
        variant="outline"
        size="sm"
        className="gap-1 text-loss hover:text-loss"
        onClick={() => onCancel(order)}
        aria-label={`Delete ${label} for ${order.symbol}`}
      >
        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
        Delete
      </Button>
    </div>
  );
}

export function PendingOrders() {
  const { pendingOrders } = useAccount();
  const { cancelPendingOrder } = useExecution();
  const [cancelling, setCancelling] = useState<PendingOrder | null>(null);

  async function handleCancel() {
    if (!cancelling) {
      return;
    }
    const order = cancelling;
    setCancelling(null);
    const result = await cancelPendingOrder(order.id);
    if (!result.ok) {
      toast.error(result.message ?? "The order could not be deleted.");
      return;
    }
    toast.success(`${pendingOrderLabel(order.type)} deleted`, {
      description: `${order.lots.toFixed(2)} ${order.symbol}`,
    });
  }

  return (
    <Card className="flex h-full flex-col overflow-hidden">
      <CardHeader className="flex-row items-start justify-between space-y-0 pb-4">
        <div className="space-y-1">
          <CardTitle>Pending orders</CardTitle>
          <p className="text-xs text-muted-foreground">
            Limits &amp; stops waiting for price
          </p>
        </div>
        <Badge variant="outline" className="text-[9px]">
          {pendingOrders.length}
        </Badge>
      </CardHeader>

      <CardContent className="flex flex-1 flex-col px-0 pb-0">
        {pendingOrders.length === 0 ? (
          <div className="flex flex-1 items-center justify-center pb-6">
            <EmptyState
              icon={Clock4}
              title="No pending orders"
              description="Buy limit, sell limit, stop and stop-limit orders appear here and on the chart."
            />
          </div>
        ) : (
          <div className="border-t border-line/60">
            {pendingOrders.map((order) => (
              <PendingOrderRow
                key={order.id}
                order={order}
                onCancel={setCancelling}
              />
            ))}
          </div>
        )}
      </CardContent>

      <ConfirmDialog
        open={Boolean(cancelling)}
        onOpenChange={(open) => {
          if (!open) {
            setCancelling(null);
          }
        }}
        title={
          cancelling
            ? `Delete ${pendingOrderLabel(cancelling.type)}?`
            : "Delete order?"
        }
        confirmLabel="Delete order"
        cancelLabel="Keep order"
        destructive
        onConfirm={handleCancel}
        description={
          cancelling ? (
            <span>
              {cancelling.lots.toFixed(2)} lots of {cancelling.symbol} at{" "}
              {formatPrice(
                cancelling.triggerPrice,
                getInstrument(cancelling.symbol).precision,
              )}{" "}
              will be removed. No position is opened.
            </span>
          ) : null
        }
      />
    </Card>
  );
}
