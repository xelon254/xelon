import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowRight,
  ArrowUpFromLine,
  BadgeCheck,
  Clock,
  ReceiptText,
  Users,
  Wallet,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { formatKes } from "@/lib/currency";
import { createClient } from "@/lib/supabase/server";
import { formatMoney } from "@/lib/utils";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Admin overview",
  description: "Pending deposits, users, and balances at a glance.",
};

type ProfileRow = {
  id: string;
  email: string | null;
  full_name: string | null;
  balance: number | string | null;
  is_admin: boolean | null;
  created_at: string | null;
};

type PendingDeposit = {
  id: string;
  user_id: string;
  amount: number | string;
  mpesa_receipt: string;
  created_at: string;
};

type ApprovedDeposit = {
  credit_amount: number | string;
};

type PendingWithdrawal = {
  amount: number | string;
};

const dateFormatter = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
});

function when(value: string | null): string {
  if (!value) {
    return "—";
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : dateFormatter.format(date);
}

function StatCard({
  label,
  value,
  hint,
  icon: Icon,
}: {
  label: string;
  value: string;
  hint: string;
  icon: typeof Wallet;
}) {
  return (
    <div className="rounded-xl border border-line bg-panel p-4">
      <div className="flex items-center justify-between">
        <p className="text-[11px] uppercase tracking-[0.12em] text-muted-foreground">
          {label}
        </p>
        <Icon className="h-4 w-4 text-brand" aria-hidden="true" />
      </div>
      <p className="mt-3 font-mono text-xl font-semibold tabular-nums">
        {value}
      </p>
      <p className="mt-1 text-[11px] text-muted-foreground">{hint}</p>
    </div>
  );
}

export default async function AdminOverviewPage() {
  const supabase = await createClient();

  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

  const [
    profilesResult,
    pendingResult,
    approvedResult,
    withdrawalsResult,
    kycResult,
  ] = await Promise.all([
    supabase
      .from("profiles")
      .select("id, email, full_name, balance, is_admin, created_at")
      .order("created_at", { ascending: false })
      .limit(500),
    supabase
      .from("manual_deposits")
      .select("id, user_id, amount, mpesa_receipt, created_at")
      .eq("status", "pending")
      .order("created_at", { ascending: false })
      .limit(10),
    supabase
      .from("manual_deposits")
      .select("credit_amount")
      .eq("status", "approved")
      .gte("processed_at", since),
    supabase
      .from("withdrawal_requests")
      .select("amount")
      .eq("status", "pending"),
    supabase
      .from("kyc_submissions")
      .select("id")
      .eq("status", "pending")
      .limit(200),
  ]);

  const profiles = (profilesResult.data ?? []) as ProfileRow[];
  const pending = (pendingResult.data ?? []) as PendingDeposit[];
  const approved = (approvedResult.data ?? []) as ApprovedDeposit[];
  const pendingWithdrawals = (withdrawalsResult.data ?? []) as PendingWithdrawal[];
  const pendingKyc = kycResult.error ? 0 : (kycResult.data ?? []).length;
  const pendingWithdrawalUsd = pendingWithdrawals.reduce(
    (sum, row) => sum + Number(row.amount),
    0,
  );

  const totalBalance = profiles.reduce(
    (sum, row) => sum + Number(row.balance ?? 0),
    0,
  );
  const admins = profiles.filter((row) => row.is_admin === true).length;
  const pendingKes = pending.reduce((sum, row) => sum + Number(row.amount), 0);
  const approvedUsd = approved.reduce(
    (sum, row) => sum + Number(row.credit_amount),
    0,
  );

  const emailById = new Map(
    profiles.map((row) => [row.id, row.email ?? "Unknown user"]),
  );

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-xl font-semibold tracking-tight">
          Admin overview
        </h1>
        <p className="mt-1 text-[12px] text-muted-foreground">
          Review funding requests, watch balances, and manage accounts.
        </p>
      </header>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <StatCard
          label="Pending deposits"
          value={String(pending.length === 10 ? "10+" : pending.length)}
          hint={`${formatKes(pendingKes)} awaiting approval`}
          icon={Clock}
        />
        <StatCard
          label="Pending withdrawals"
          value={String(pendingWithdrawals.length)}
          hint={`${formatMoney(pendingWithdrawalUsd)} awaiting payout`}
          icon={ArrowUpFromLine}
        />
        <StatCard
          label="Pending KYC"
          value={String(pendingKyc === 200 ? "200+" : pendingKyc)}
          hint="Identity checks awaiting review"
          icon={BadgeCheck}
        />
        <StatCard
          label="Approved · 30 days"
          value={formatMoney(approvedUsd)}
          hint="Credited from manual till deposits"
          icon={ReceiptText}
        />
        <StatCard
          label="Users"
          value={String(profiles.length === 500 ? "500+" : profiles.length)}
          hint={`${admins} admin${admins === 1 ? "" : "s"}`}
          icon={Users}
        />
        <StatCard
          label="Client balances"
          value={formatMoney(totalBalance)}
          hint="Sum of all account balances"
          icon={Wallet}
        />
      </div>

      <section className="rounded-xl border border-line bg-panel">
        <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold">Recent pending deposits</h2>
            <p className="text-[11px] text-muted-foreground">
              Match the code against the till statement before approving.
            </p>
          </div>
          <Link
            href="/admin/deposits"
            className="inline-flex items-center gap-1 text-[11px] font-medium text-brand transition-colors hover:text-brand/80"
          >
            Open deposits
            <ArrowRight className="h-3 w-3" aria-hidden="true" />
          </Link>
        </div>
        {pending.length === 0 ? (
          <p className="px-4 py-8 text-center text-[13px] text-muted-foreground">
            No pending deposits.
          </p>
        ) : (
          <ul className="divide-y divide-line">
            {pending.slice(0, 6).map((row) => (
              <li
                key={row.id}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
              >
                <div className="min-w-0">
                  <p className="truncate text-[12.5px] font-medium">
                    {emailById.get(row.user_id) ?? "Unknown user"}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    {when(row.created_at)} · code{" "}
                    <span className="font-mono uppercase">{row.mpesa_receipt}</span>
                  </p>
                </div>
                <span className="font-mono text-[12px] tabular-nums">
                  {formatKes(Number(row.amount))}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-xl border border-line bg-panel">
        <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
          <h2 className="text-sm font-semibold">Newest users</h2>
          <Link
            href="/admin/users"
            className="inline-flex items-center gap-1 text-[11px] font-medium text-brand transition-colors hover:text-brand/80"
          >
            Manage users
            <ArrowRight className="h-3 w-3" aria-hidden="true" />
          </Link>
        </div>
        {profiles.length === 0 ? (
          <p className="px-4 py-8 text-center text-[13px] text-muted-foreground">
            No users yet.
          </p>
        ) : (
          <ul className="divide-y divide-line">
            {profiles.slice(0, 6).map((row) => (
              <li
                key={row.id}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
              >
                <div className="min-w-0">
                  <p className="truncate text-[12.5px] font-medium">
                    {row.email ?? "Unknown user"}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    Joined {when(row.created_at)}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {row.is_admin ? <Badge variant="warning">Admin</Badge> : null}
                  <span className="font-mono text-[12px] tabular-nums">
                    {formatMoney(Number(row.balance ?? 0))}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
