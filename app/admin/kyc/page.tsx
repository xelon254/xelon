import type { Metadata } from "next";

import {
  AdminKycView,
  type AdminKycRow,
} from "@/components/admin/admin-kyc-view";
import type { KycChecks } from "@/lib/kyc/shared";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "KYC review",
  description: "Review National ID verification submissions.",
};

type KycSubmissionRow = {
  id: string;
  user_id: string;
  status: "pending" | "approved" | "rejected";
  full_name: string | null;
  id_number: string | null;
  date_of_birth: string | null;
  reject_reason: string | null;
  created_at: string;
  reviewed_at: string | null;
  checks: KycChecks | null;
};

type ProfileEmailRow = {
  id: string;
  email: string | null;
};

export default async function AdminKycPage() {
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("kyc_submissions")
    .select(
      "id, user_id, status, full_name, id_number, date_of_birth, reject_reason, created_at, reviewed_at, checks",
    )
    .order("created_at", { ascending: false })
    .limit(200);

  const submissions = (data ?? []) as KycSubmissionRow[];
  const userIds = Array.from(new Set(submissions.map((row) => row.user_id)));
  const emailById = new Map<string, string>();

  if (userIds.length > 0) {
    const { data: profiles } = await supabase
      .from("profiles")
      .select("id, email")
      .in("id", userIds);
    for (const profile of (profiles ?? []) as ProfileEmailRow[]) {
      emailById.set(profile.id, profile.email ?? "Unknown user");
    }
  }

  const rows: AdminKycRow[] = submissions.map((row) => ({
    id: row.id,
    email: emailById.get(row.user_id) ?? "Unknown user",
    status: row.status,
    fullName: row.full_name,
    idNumber: row.id_number,
    dateOfBirth: row.date_of_birth,
    rejectReason: row.reject_reason,
    createdAt: row.created_at,
    reviewedAt: row.reviewed_at,
    checks: row.checks,
  }));

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-xl font-bold tracking-tight">KYC review</h1>
        <p className="mt-1 text-[12px] text-muted-foreground">
          Check the National ID front, back, and selfie before approving
          withdrawals.
        </p>
      </header>

      {error ? (
        <div
          className="rounded-xl border border-loss/25 bg-loss/[0.05] px-4 py-3 text-[12px] text-loss"
          role="alert"
        >
          Could not load KYC submissions. Make sure supabase/kyc.sql has been
          run against the database, then refresh this page.
        </div>
      ) : (
        <AdminKycView rows={rows} />
      )}
    </div>
  );
}
