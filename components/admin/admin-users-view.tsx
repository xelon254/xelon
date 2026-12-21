"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  LoaderCircle,
  Search,
  ShieldCheck,
  Trash2,
  UserPlus,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";

import {
  adjustUserBalance,
  createUser,
  deleteUser,
  setUserAdmin,
} from "@/app/actions/admin-users";
import { ConfirmDialog } from "@/components/confirm-dialog";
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
import {
  KYC_STATUS_LABELS,
  type KycStatus,
} from "@/lib/kyc/shared";
import { formatMoney } from "@/lib/utils";

export type AdminUserRow = {
  id: string;
  email: string;
  fullName: string | null;
  balanceUsd: number;
  isAdmin: boolean;
  kycStatus: KycStatus;
  createdAt: string | null;
};

function kycBadgeVariant(status: KycStatus) {
  if (status === "approved") {
    return "success" as const;
  }
  if (status === "pending") {
    return "warning" as const;
  }
  if (status === "rejected") {
    return "destructive" as const;
  }
  return "outline" as const;
}

const dateFormatter = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
});

function joined(value: string | null): string {
  if (!value) {
    return "—";
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : dateFormatter.format(date);
}

export function AdminUsersView({
  rows,
  currentUserId,
}: {
  rows: AdminUserRow[];
  currentUserId: string;
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [query, setQuery] = useState("");
  const [adjustTarget, setAdjustTarget] = useState<AdminUserRow | null>(null);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [adjusting, setAdjusting] = useState(false);
  const [accessTarget, setAccessTarget] = useState<{
    row: AdminUserRow;
    makeAdmin: boolean;
  } | null>(null);
  const [accessBusy, setAccessBusy] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [newEmail, setNewEmail] = useState("");
  const [newName, setNewName] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [addError, setAddError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<AdminUserRow | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);

  const needle = query.trim().toLowerCase();
  const filtered = needle
    ? rows.filter(
        (row) =>
          row.email.toLowerCase().includes(needle) ||
          (row.fullName ?? "").toLowerCase().includes(needle),
      )
    : rows;

  function openAdjust(row: AdminUserRow) {
    setAdjustTarget(row);
    setAmount("");
    setReason("");
    setFormError(null);
  }

  async function submitAdjust() {
    if (!adjustTarget) {
      return;
    }
    const value = Number.parseFloat(amount);
    if (!Number.isFinite(value) || value === 0) {
      setFormError("Enter a positive amount to credit or a negative amount to debit.");
      return;
    }

    setAdjusting(true);
    setFormError(null);
    const result = await adjustUserBalance({
      userId: adjustTarget.id,
      amount: value,
      reason,
    });
    setAdjusting(false);

    if (!result.ok) {
      setFormError(result.error);
      return;
    }

    toast.success("Balance updated", {
      description: `${adjustTarget.email} · ${value > 0 ? "+" : ""}${formatMoney(value)}`,
    });
    setAdjustTarget(null);
    startTransition(() => router.refresh());
  }

  function openAdd() {
    setAddOpen(true);
    setNewEmail("");
    setNewName("");
    setNewPassword("");
    setAddError(null);
  }

  async function submitCreate() {
    if (!newEmail.trim()) {
      setAddError("Enter an email address.");
      return;
    }
    if (newPassword.length < 8) {
      setAddError("Use a temporary password of at least 8 characters.");
      return;
    }

    setCreating(true);
    setAddError(null);
    const result = await createUser({
      email: newEmail,
      fullName: newName,
      password: newPassword,
    });
    setCreating(false);

    if (!result.ok) {
      setAddError(result.error);
      return;
    }

    toast.success("User created", {
      description: `${newEmail.trim()} can sign in with the temporary password.`,
    });
    setAddOpen(false);
    startTransition(() => router.refresh());
  }

  async function submitRemove() {
    if (!removeTarget) {
      return;
    }
    setRemoveBusy(true);
    const result = await deleteUser(removeTarget.id);
    setRemoveBusy(false);
    setRemoveTarget(null);

    if (!result.ok) {
      toast.error("Could not remove user", { description: result.error });
      return;
    }

    toast.success("User removed", {
      description: `${removeTarget.email} no longer has access.`,
    });
    startTransition(() => router.refresh());
  }

  async function submitAccessChange() {
    if (!accessTarget) {
      return;
    }
    setAccessBusy(true);
    const result = await setUserAdmin({
      userId: accessTarget.row.id,
      isAdmin: accessTarget.makeAdmin,
    });
    setAccessBusy(false);

    if (!result.ok) {
      toast.error("Access update failed", { description: result.error });
      setAccessTarget(null);
      return;
    }

    toast.success(
      accessTarget.makeAdmin ? "Admin access granted" : "Admin access revoked",
      { description: accessTarget.row.email },
    );
    setAccessTarget(null);
    startTransition(() => router.refresh());
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full max-w-sm">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            type="search"
            placeholder="Search email or name…"
            aria-label="Search users"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="h-9 pl-9"
          />
        </div>
        <Button type="button" onClick={openAdd}>
          <UserPlus aria-hidden="true" />
          Add user
        </Button>
      </div>

      <section className="rounded-xl border border-line bg-panel">
        {filtered.length === 0 ? (
          <p className="px-4 py-8 text-center text-[13px] text-muted-foreground">
            No matching users.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>User</TableHead>
                  <TableHead className="text-right">Balance</TableHead>
                  <TableHead>Joined</TableHead>
                  <TableHead>Access</TableHead>
                  <TableHead>KYC</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((row) => {
                  const isSelf = row.id === currentUserId;
                  return (
                    <TableRow key={row.id}>
                      <TableCell>
                        <p className="text-[12.5px] font-medium">
                          {row.email}
                          {isSelf ? (
                            <span className="ml-1.5 text-[10px] text-muted-foreground">
                              (you)
                            </span>
                          ) : null}
                        </p>
                        {row.fullName ? (
                          <p className="text-[11px] text-muted-foreground">
                            {row.fullName}
                          </p>
                        ) : null}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-right font-mono text-[12px] tabular-nums">
                        {formatMoney(row.balanceUsd)}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-[12px] text-muted-foreground">
                        {joined(row.createdAt)}
                      </TableCell>
                      <TableCell>
                        {row.isAdmin ? (
                          <Badge variant="warning">
                            <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                            Admin
                          </Badge>
                        ) : (
                          <Badge variant="outline">User</Badge>
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge variant={kycBadgeVariant(row.kycStatus)}>
                          {KYC_STATUS_LABELS[row.kycStatus]}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex justify-end gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => openAdjust(row)}
                          >
                            <Wallet aria-hidden="true" />
                            Adjust
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant={row.isAdmin ? "destructive" : "secondary"}
                            disabled={isSelf}
                            title={
                              isSelf
                                ? "You cannot change your own admin access"
                                : undefined
                            }
                            onClick={() =>
                              setAccessTarget({
                                row,
                                makeAdmin: !row.isAdmin,
                              })
                            }
                          >
                            {row.isAdmin ? "Revoke admin" : "Make admin"}
                          </Button>
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            aria-label={`Remove ${row.email}`}
                            title={
                              isSelf
                                ? "You cannot remove your own account"
                                : row.isAdmin
                                  ? "Revoke admin access first"
                                  : "Remove user"
                            }
                            disabled={isSelf || row.isAdmin}
                            onClick={() => setRemoveTarget(row)}
                            className="text-muted-foreground hover:text-loss"
                          >
                            <Trash2 aria-hidden="true" />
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

      <Dialog
        open={adjustTarget !== null}
        onOpenChange={(next) => {
          if (!next && !adjusting) {
            setAdjustTarget(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Adjust balance</DialogTitle>
            <DialogDescription>
              {adjustTarget
                ? `${adjustTarget.email} · current balance ${formatMoney(adjustTarget.balanceUsd)}. Positive credits, negative debits.`
                : undefined}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="adjust-amount">Amount (USD)</Label>
              <Input
                id="adjust-amount"
                type="number"
                inputMode="decimal"
                step="0.01"
                placeholder="e.g. 50 or -20"
                value={amount}
                onChange={(event) => {
                  setAmount(event.target.value);
                  setFormError(null);
                }}
                disabled={adjusting}
                className="font-mono tabular-nums"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="adjust-reason">Reason</Label>
              <Input
                id="adjust-reason"
                type="text"
                placeholder="Bonus, correction, refund…"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                disabled={adjusting}
              />
              <p className="text-[11px] text-muted-foreground">
                Saved to balance logs with your admin id.
              </p>
            </div>
            {formError ? (
              <p className="text-xs text-loss" role="alert">
                {formError}
              </p>
            ) : null}
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setAdjustTarget(null)}
              disabled={adjusting}
            >
              Cancel
            </Button>
            <Button type="button" onClick={submitAdjust} disabled={adjusting}>
              {adjusting ? (
                <>
                  <LoaderCircle className="animate-spin" aria-hidden="true" />
                  Saving…
                </>
              ) : (
                "Apply adjustment"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={addOpen}
        onOpenChange={(next) => {
          if (!next && !creating) {
            setAddOpen(false);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add user</DialogTitle>
            <DialogDescription>
              Creates an account immediately. Share the email and temporary
              password with the trader — they can change it after signing in.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="new-user-email">Email</Label>
              <Input
                id="new-user-email"
                type="email"
                autoComplete="off"
                placeholder="trader@example.com"
                value={newEmail}
                onChange={(event) => {
                  setNewEmail(event.target.value);
                  setAddError(null);
                }}
                disabled={creating}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="new-user-name">Full name (optional)</Label>
              <Input
                id="new-user-name"
                type="text"
                autoComplete="off"
                placeholder="Jane Doe"
                value={newName}
                onChange={(event) => setNewName(event.target.value)}
                disabled={creating}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="new-user-password">Temporary password</Label>
              <Input
                id="new-user-password"
                type="text"
                autoComplete="new-password"
                placeholder="At least 8 characters"
                value={newPassword}
                onChange={(event) => {
                  setNewPassword(event.target.value);
                  setAddError(null);
                }}
                disabled={creating}
                className="font-mono"
              />
              <p className="text-[11px] text-muted-foreground">
                Shown in plain text so you can copy it before closing.
              </p>
            </div>
            {addError ? (
              <p className="text-xs text-loss" role="alert">
                {addError}
              </p>
            ) : null}
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setAddOpen(false)}
              disabled={creating}
            >
              Cancel
            </Button>
            <Button type="button" onClick={submitCreate} disabled={creating}>
              {creating ? (
                <>
                  <LoaderCircle className="animate-spin" aria-hidden="true" />
                  Creating…
                </>
              ) : (
                "Create user"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={removeTarget !== null}
        onOpenChange={(next) => {
          if (!next) {
            setRemoveTarget(null);
          }
        }}
        title="Remove this user?"
        description={
          removeTarget
            ? `${removeTarget.email} loses access immediately. Their profile and trading data are deleted permanently.`
            : undefined
        }
        confirmLabel="Remove user"
        destructive
        loading={removeBusy}
        onConfirm={submitRemove}
      />

      <ConfirmDialog
        open={accessTarget !== null}
        onOpenChange={(next) => {
          if (!next) {
            setAccessTarget(null);
          }
        }}
        title={
          accessTarget?.makeAdmin ? "Grant admin access?" : "Revoke admin access?"
        }
        description={
          accessTarget
            ? `${accessTarget.row.email} ${
                accessTarget.makeAdmin
                  ? "will be able to view all deposits and manage balances."
                  : "will lose access to the admin area."
              }`
            : undefined
        }
        confirmLabel={accessTarget?.makeAdmin ? "Grant access" : "Revoke access"}
        destructive={accessTarget?.makeAdmin === false}
        loading={accessBusy}
        onConfirm={submitAccessChange}
      />
    </div>
  );
}
