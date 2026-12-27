import type { Metadata } from "next";

import {
  AdminDepositsView,
  type AdminDepositRow,
} from "@/components/admin/admin-deposits-view";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Manual deposits",
  description: "Review and approve manual M-Pesa till deposits.",
};

type DepositRecord = {
  id: string;
  user_id: string;
  amount: number | string;
  credit_amount: number | string;
  mpesa_receipt: string;
  status: "pending" | "approved" | "rejected";
  rejection_reason: string | null;
  created_at: string;
  processed_at: string | null;
};

export default async function AdminDepositsPage() {
  const supabase = await createClient();

  const { data } = await supabase
    .from("manual_deposits")
    .select(
      "id, user_id, amount, credit_amount, mpesa_receipt, status, rejection_reason, created_at, processed_at",
    )
    .order("created_at", { ascending: false })
    .limit(200);

  const deposits = (data ?? []) as DepositRecord[];

  const userIds = Array.from(new Set(deposits.map((row) => row.user_id)));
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

  const rows: AdminDepositRow[] = deposits.map((row) => ({
    id: row.id,
    email: emails.get(row.user_id) ?? "Unknown user",
    amountKes: Number(row.amount),
    creditUsd: Number(row.credit_amount),
    receipt: row.mpesa_receipt,
    status: row.status,
    rejectionReason: row.rejection_reason,
    createdAt: row.created_at,
    processedAt: row.processed_at,
  }));

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-xl font-bold tracking-tight">
          Manual deposits
        </h1>
        <p className="mt-1 text-[12px] text-muted-foreground">
          Approve till payments only after you find the matching M-Pesa receipt
          in your statement.
        </p>
      </header>

      <AdminDepositsView rows={rows} />
    </div>
  );
}
