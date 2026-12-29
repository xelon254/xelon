"use server";

import { revalidatePath } from "next/cache";

import { normalizeKenyanPhone } from "@/lib/payments/phone";
import type { PaymentResult } from "@/lib/services/types";
import { createClient } from "@/lib/supabase/server";
import { isUuid } from "@/lib/utils";

export type WithdrawalActionResult = { ok: true } | { ok: false; error: string };

const MAX_WITHDRAWAL_USD = 1_000_000;

export async function requestWithdrawal(input: {
  amount: number;
  phone: string;
}): Promise<PaymentResult> {
  const phone = normalizeKenyanPhone(input.phone ?? "");
  if (!phone) {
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
    .select("balance, bonus_balance, kyc_status")
    .eq("id", user.id)
    .maybeSingle();
  if (profile?.kyc_status !== "approved") {
    return { ok: false, reason: "KYC_REQUIRED" };
  }
  const balance = Number(profile?.balance ?? 0);
  const bonusBalance = Math.max(0, Number(profile?.bonus_balance ?? 0));
  const withdrawable = Math.max(
    0,
    Math.round((balance - Math.min(bonusBalance, Math.max(balance, 0))) * 100) /
      100,
  );
  if (!Number.isFinite(withdrawable) || amount > withdrawable) {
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
  if (!isUuid(withdrawalId)) {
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
  if (!isUuid(withdrawalId)) {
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
