"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, LoaderCircle, X } from "lucide-react";
import { toast } from "sonner";

import { approveDeposit, rejectDeposit } from "@/app/actions/manual-deposit";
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
import { formatKes } from "@/lib/currency";
import { cn, formatDateTime, formatMoney } from "@/lib/utils";

const OTHER_REASON = "Other reason (use the note below)";

const rejectReasons = [
  "Amount received differs from the amount entered. Please double-check the amount and resend.",
  "Receipt code was not found on the M-Pesa statement.",
  "No matching payment was received.",
  "This receipt code was already used.",
  "Payment was sent to a different till or account.",
  OTHER_REASON,
];

export type AdminDepositRow = {
  id: string;
  email: string;
  amountKes: number;
  creditUsd: number;
  receipt: string;
  status: "pending" | "approved" | "rejected";
  rejectionReason: string | null;
  createdAt: string;
  processedAt: string | null;
};

export function AdminDepositsView({ rows }: { rows: AdminDepositRow[] }) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<AdminDepositRow | null>(null);
  const [rejectReason, setRejectReason] = useState(rejectReasons[0]);
  const [rejectNote, setRejectNote] = useState("");

  function openReject(row: AdminDepositRow) {
    setRejectTarget(row);
    setRejectReason(rejectReasons[0]);
    setRejectNote("");
  }

  const pending = rows.filter((row) => row.status === "pending");
  const processed = rows.filter((row) => row.status !== "pending");

  async function handleApprove(row: AdminDepositRow) {
    setPendingId(row.id);
    const result = await approveDeposit(row.id);
    setPendingId(null);

    if (!result.ok) {
      toast.error("Approval failed", { description: result.error });
      return;
    }

    toast.success("Deposit approved", {
      description: `${row.email} credited ${formatMoney(row.creditUsd)}.`,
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
        ? note || "Deposit was not approved."
        : note
          ? `${rejectReason} Note: ${note}`
          : rejectReason;

    const target = rejectTarget;
    setPendingId(target.id);
    const result = await rejectDeposit(target.id, reason);
    setPendingId(null);
    setRejectTarget(null);

    if (!result.ok) {
      toast.error("Rejection failed", { description: result.error });
      return;
    }

    toast.success("Deposit rejected", {
      description: `${target.receipt} was not credited.`,
    });
    startTransition(() => router.refresh());
  }

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-line bg-panel">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold">Pending manual deposits</h2>
            <p className="text-[11px] text-muted-foreground">
              Verify the M-Pesa code, then approve to credit the user&apos;s USD
              balance.
            </p>
          </div>
          <Badge variant={pending.length ? "warning" : "outline"}>
            {pending.length} pending
          </Badge>
        </div>

        {pending.length === 0 ? (
          <p className="px-4 py-8 text-center text-[13px] text-muted-foreground">
            No pending deposits.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>User</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead className="text-right">Credits</TableHead>
                  <TableHead>M-Pesa code</TableHead>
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
                      <TableCell className="text-[12px]">
                        {row.email}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-right font-mono text-[12px] tabular-nums">
                        {formatKes(row.amountKes)}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-right font-mono text-[12px] tabular-nums">
                        {formatMoney(row.creditUsd)}
                      </TableCell>
                      <TableCell className="font-mono text-[12px] uppercase tracking-wide">
                        {row.receipt}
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
          <h2 className="text-sm font-semibold">Processed deposits</h2>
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
                  <TableHead>Submitted</TableHead>
                  <TableHead>User</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead>M-Pesa code</TableHead>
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
                      {formatKes(row.amountKes)}
                    </TableCell>
                    <TableCell className="font-mono text-[12px] uppercase tracking-wide">
                      {row.receipt}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={row.status === "approved" ? "success" : "destructive"}
                        title={row.rejectionReason ?? undefined}
                      >
                        {row.status === "approved" ? "Approved" : "Rejected"}
                      </Badge>
                    </TableCell>
                    <TableCell className="max-w-[220px] text-[11px] text-muted-foreground">
                      {row.rejectionReason ?? "—"}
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
            <DialogTitle>Reject this deposit?</DialogTitle>
            <DialogDescription>
              {rejectTarget
                ? `${formatKes(rejectTarget.amountKes)} from ${rejectTarget.email} · code ${rejectTarget.receipt}. The user will not be credited.`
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
              <Label htmlFor="reject-note">Note (optional)</Label>
              <Input
                id="reject-note"
                type="text"
                placeholder="e.g. Received KES 1,000 but request was KES 2,000"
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
                "Reject deposit"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
