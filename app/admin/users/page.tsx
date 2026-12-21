import type { Metadata } from "next";

import {
  AdminUsersView,
  type AdminUserRow,
} from "@/components/admin/admin-users-view";
import { isKycStatus } from "@/lib/kyc/shared";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Users",
  description: "Accounts, balances, and admin access.",
};

type ProfileRow = {
  id: string;
  email: string | null;
  full_name: string | null;
  balance: number | string | null;
  is_admin: boolean | null;
  kyc_status: string | null;
  created_at: string | null;
};

export default async function AdminUsersPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { data } = await supabase
    .from("profiles")
    .select("id, email, full_name, balance, is_admin, kyc_status, created_at")
    .order("created_at", { ascending: false })
    .limit(300);

  const rows: AdminUserRow[] = ((data ?? []) as ProfileRow[]).map((row) => ({
    id: row.id,
    email: row.email ?? "Unknown user",
    fullName: row.full_name,
    balanceUsd: Number(row.balance ?? 0),
    isAdmin: row.is_admin === true,
    kycStatus: isKycStatus(row.kyc_status) ? row.kyc_status : "unverified",
    createdAt: row.created_at,
  }));

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-xl font-semibold tracking-tight">Users</h1>
        <p className="mt-1 text-[12px] text-muted-foreground">
          Adjust balances (every change is logged) and grant admin access.
        </p>
      </header>

      <AdminUsersView rows={rows} currentUserId={user?.id ?? ""} />
    </div>
  );
}
