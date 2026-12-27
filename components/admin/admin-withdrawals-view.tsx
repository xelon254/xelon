"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, LoaderCircle, X } from "lucide-react";
import { toast } from "sonner";

import {
  approveWithdrawal,
  rejectWithdrawal,
} from "@/app/actions/withdrawals";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn, formatDateTime, formatMoney } from "@/lib/utils";

export type AdminWithdrawalRow = {
  id: string;
  email: string;
  amountUsd: number;
  phone: string;
  status: "pending" | "approved" | "rejected";
  reason: string | null;
  createdAt: string;
  processedAt: string | null;
};

const OTHER_REASON = "Other reason (use the note below)";

const rejectReasons = [
  "Insufficient funds to cover this payout.",
  "Phone number could not be verified.",
  "Duplicate withdrawal request.",
  "Payout details conflict. Please double-check your number and request again.",
  OTHER_REASON,
];

export function AdminWithdrawalsView({ rows }: { rows: AdminWithdrawalRow[] }) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<AdminWithdrawalRow | null>(
    null,
  );
  const [rejectReason, setRejectReason] = useState(rejectReasons[0]);
  const [rejectNote, setRejectNote] = useState("");

  const pending = rows.filter((row) => row.status === "pending");
  const processed = rows.filter((row) => row.status !== "pending");

  function openReject(row: AdminWithdrawalRow) {
    setRejectTarget(row);
    setRejectReason(rejectReasons[0]);
    setRejectNote("");
  }

  async function handleApprove(row: AdminWithdrawalRow) {
    setPendingId(row.id);
    const result = await approveWithdrawal(row.id);
    setPendingId(null);

    if (!result.ok) {
      toast.error("Approval failed", { description: result.error });
      return;
    }

    toast.success("Withdrawal approved", {
      description: `${row.email} · ${formatMoney(row.amountUsd)} to ${row.phone}.`,
    });
    startTransition(() => router.refresh());
  }

  async function handleReject() {
    if (!rejectTarget) {
      return;
    }
    const note = rejectNote.trim();
    const reason =
      rejectReason === OTHER_REASON
        ? note || "Withdrawal was not approved."
        : note
          ? `${rejectReason} Note: ${note}`
          : rejectReason;

    const target = rejectTarget;
    setPendingId(target.id);
    const result = await rejectWithdrawal(target.id, reason);
    setPendingId(null);
    setRejectTarget(null);

    if (!result.ok) {
      toast.error("Rejection failed", { description: result.error });
      return;
    }

    toast.success("Withdrawal rejected", {
      description: `${formatMoney(target.amountUsd)} to ${target.phone} was not sent.`,
    });
    startTransition(() => router.refresh());
  }

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-line bg-panel">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold">Pending withdrawals</h2>
            <p className="text-[11px] text-muted-foreground">
              Send the M-Pesa payout, then approve to debit the user&apos;s
              balance.
            </p>
          </div>
          <Badge variant={pending.length ? "warning" : "outline"}>
            {pending.length} pending
          </Badge>
        </div>

        {pending.length === 0 ? (
          <p className="px-4 py-8 text-center text-[13px] text-muted-foreground">
            No pending withdrawals.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>User</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead>M-Pesa phone</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pending.map((row) => {
                  const busy = pendingId === row.id;
                  return (
                    <TableRow key={row.id}>
                      <TableCell className="whitespace-nowrap text-[12px] text-muted-foreground">
                        {formatDateTime(row.createdAt)}
                      </TableCell>
                      <TableCell className="text-[12px]">{row.email}</TableCell>
                      <TableCell className="whitespace-nowrap text-right font-mono text-[12px] tabular-nums">
                        {formatMoney(row.amountUsd)}
                      </TableCell>
                      <TableCell className="font-mono text-[12px] tabular-nums">
                        {row.phone}
                      </TableCell>
                      <TableCell>
                        <div className="flex justify-end gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => handleApprove(row)}
                            disabled={busy}
                            aria-busy={busy}
                            className="bg-amber-400 text-black hover:bg-amber-300"
                          >
                            {busy ? (
                              <LoaderCircle
                                className="animate-spin"
                                aria-hidden="true"
                              />
                            ) : (
                              <Check aria-hidden="true" />
                            )}
                            Approve
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="destructive"
                            onClick={() => openReject(row)}
                            disabled={busy}
                          >
                            <X aria-hidden="true" />
                            Reject
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </section>

      <section className="rounded-xl border border-line bg-panel">
        <div className="border-b border-line px-4 py-3">
          <h2 className="text-sm font-semibold">Processed withdrawals</h2>
        </div>
        {processed.length === 0 ? (
          <p className="px-4 py-8 text-center text-[13px] text-muted-foreground">
            Nothing processed yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Requested</TableHead>
                  <TableHead>User</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead>M-Pesa phone</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Reason</TableHead>
                  <TableHead>Processed</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {processed.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="whitespace-nowrap text-[12px] text-muted-foreground">
                      {formatDateTime(row.createdAt)}
                    </TableCell>
                    <TableCell className="text-[12px]">{row.email}</TableCell>
                    <TableCell className="whitespace-nowrap text-right font-mono text-[12px] tabular-nums">
                      {formatMoney(row.amountUsd)}
                    </TableCell>
                    <TableCell className="font-mono text-[12px] tabular-nums">
                      {row.phone}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={row.status === "approved" ? "success" : "destructive"}
                      >
                        {row.status === "approved" ? "Approved" : "Rejected"}
                      </Badge>
                    </TableCell>
                    <TableCell className="max-w-[220px] text-[11px] text-muted-foreground">
                      {row.reason ?? "—"}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-[12px] text-muted-foreground">
                      {formatDateTime(row.processedAt)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </section>

      <Dialog
        open={rejectTarget !== null}
        onOpenChange={(next) => {
          if (!next) {
            setRejectTarget(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reject this withdrawal?</DialogTitle>
            <DialogDescription>
              {rejectTarget
                ? `${formatMoney(rejectTarget.amountUsd)} to ${rejectTarget.phone} from ${rejectTarget.email}. The user is not debited.`
                : undefined}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <p className="text-sm font-semibold">Reason shown to the user</p>
            <div className="space-y-1.5" role="radiogroup" aria-label="Rejection reason">
              {rejectReasons.map((reason) => {
                const active = rejectReason === reason;
                return (
                  <button
                    key={reason}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setRejectReason(reason)}
                    className={cn(
                      "flex w-full items-start gap-2.5 rounded-lg border px-3 py-2 text-left text-[12px] transition-colors",
                      active
                        ? "border-primary/50 bg-primary/[0.07]"
                        : "border-line hover:bg-foreground/[0.025]",
                    )}
                  >
                    <span
                      className={cn(
                        "mt-0.5 grid h-3.5 w-3.5 shrink-0 place-items-center rounded-full border",
                        active ? "border-primary" : "border-line",
                      )}
                    >
                      {active ? (
                        <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                      ) : null}
                    </span>
                    {reason}
                  </button>
                );
              })}
            </div>

            <div className="space-y-2">
              <Label htmlFor="withdraw-reject-note">Note (optional)</Label>
              <Input
                id="withdraw-reject-note"
                type="text"
                placeholder="e.g. Cash-out failed, please request again"
                value={rejectNote}
                onChange={(event) => setRejectNote(event.target.value)}
              />
            </div>
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setRejectTarget(null)}
              disabled={pendingId !== null}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={handleReject}
              disabled={pendingId !== null}
            >
              {pendingId !== null ? (
                <>
                  <LoaderCircle className="animate-spin" aria-hidden="true" />
                  Rejecting…
                </>
              ) : (
                "Reject withdrawal"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
