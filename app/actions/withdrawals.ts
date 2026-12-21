"use server";

import { revalidatePath } from "next/cache";

import type { PaymentResult } from "@/lib/services/types";
import { createClient } from "@/lib/supabase/server";

export type WithdrawalActionResult = { ok: true } | { ok: false; error: string };

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_WITHDRAWAL_USD = 1_000_000;

function normalizePhone(value: string): string {
  return value.replace(/[\s\-().+]/g, "");
}

function isValidPhone(value: string): boolean {
  return /^(?:254|0)[71]\d{8}$/.test(normalizePhone(value));
}

export async function requestWithdrawal(input: {
  amount: number;
  phone: string;
}): Promise<PaymentResult> {
  const phone = normalizePhone(input.phone ?? "");
  if (!isValidPhone(phone)) {
    return { ok: false, reason: "INVALID_PHONE" };
  }

  const amount = Math.round(input.amount * 100) / 100;
  if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_WITHDRAWAL_USD) {
    return { ok: false, reason: "INVALID_AMOUNT" };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { ok: false, reason: "UNKNOWN" };
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("balance, kyc_status")
    .eq("id", user.id)
    .maybeSingle();
  if (profile?.kyc_status !== "approved") {
    return { ok: false, reason: "KYC_REQUIRED" };
  }
  const balance = Number(profile?.balance ?? 0);
  if (!Number.isFinite(balance) || amount > balance) {
    return { ok: false, reason: "INSUFFICIENT_FUNDS" };
  }

  const { error } = await supabase.from("withdrawal_requests").insert({
    user_id: user.id,
    amount,
    phone,
  });

  if (error) {
    if (error.code === "42501") {
      return { ok: false, reason: "KYC_REQUIRED" };
    }
    return { ok: false, reason: "UNKNOWN" };
  }

  revalidatePath("/dashboard");
  revalidatePath("/admin/withdrawals");
  return { ok: true };
}

export async function approveWithdrawal(
  withdrawalId: string,
): Promise<WithdrawalActionResult> {
  if (!UUID_PATTERN.test(withdrawalId)) {
    return { ok: false, error: "Invalid withdrawal." };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("approve_withdrawal", {
    p_withdrawal_id: withdrawalId,
  });

  if (error) {
    return {
      ok: false,
      error: error.message.includes("Access denied")
        ? "You do not have admin access."
        : error.message || "Could not approve the withdrawal.",
    };
  }

  revalidatePath("/admin/withdrawals");
  revalidatePath("/admin");
  return { ok: true };
}

export async function rejectWithdrawal(
  withdrawalId: string,
  reason: string,
): Promise<WithdrawalActionResult> {
  if (!UUID_PATTERN.test(withdrawalId)) {
    return { ok: false, error: "Invalid withdrawal." };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("reject_withdrawal", {
    p_withdrawal_id: withdrawalId,
    p_reason: reason,
  });

  if (error) {
    return {
      ok: false,
      error: error.message.includes("Access denied")
        ? "You do not have admin access."
        : error.message || "Could not reject the withdrawal.",
    };
  }

  revalidatePath("/admin/withdrawals");
  revalidatePath("/admin");
  return { ok: true };
}
