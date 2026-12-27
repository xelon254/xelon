import type { Metadata } from "next";

import {
  AdminWithdrawalsView,
  type AdminWithdrawalRow,
} from "@/components/admin/admin-withdrawals-view";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Withdrawals",
  description: "Review and confirm M-Pesa withdrawal requests.",
};

type WithdrawalRecord = {
  id: string;
  user_id: string;
  amount: number | string;
  phone: string;
  status: "pending" | "approved" | "rejected";
  rejection_reason: string | null;
  created_at: string;
  processed_at: string | null;
};

export default async function AdminWithdrawalsPage() {
  const supabase = await createClient();

  const { data } = await supabase
    .from("withdrawal_requests")
    .select(
      "id, user_id, amount, phone, status, rejection_reason, created_at, processed_at",
    )
    .order("created_at", { ascending: false })
    .limit(200);

  const withdrawals = (data ?? []) as WithdrawalRecord[];

  const userIds = Array.from(new Set(withdrawals.map((row) => row.user_id)));
  const emails = new Map<string, string>();
  if (userIds.length > 0) {
    const { data: profiles } = await supabase
      .from("profiles")
      .select("id, email")
      .in("id", userIds);
    (profiles ?? []).forEach((row) => {
      if (row.email) {
        emails.set(row.id as string, row.email as string);
      }
    });
  }

  const rows: AdminWithdrawalRow[] = withdrawals.map((row) => ({
    id: row.id,
    email: emails.get(row.user_id) ?? "Unknown user",
    amountUsd: Number(row.amount),
    phone: row.phone,
    status: row.status,
    reason: row.rejection_reason,
    createdAt: row.created_at,
    processedAt: row.processed_at,
  }));

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-xl font-bold tracking-tight">Withdrawals</h1>
        <p className="mt-1 text-[12px] text-muted-foreground">
          Confirm the payout to the user&apos;s M-Pesa number, then approve to
          debit their balance.
        </p>
      </header>

      <AdminWithdrawalsView rows={rows} />
    </div>
  );
}
