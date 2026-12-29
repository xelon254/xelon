"use server";

import { revalidatePath } from "next/cache";

import { MAX_DEPOSIT_KES, formatKes, minKesDeposit, usdFromKes } from "@/lib/currency";
import { createClient } from "@/lib/supabase/server";
import {
  isUuid,
  isValidMpesaReceipt,
  normalizeMpesaReceipt,
} from "@/lib/utils";

export type DepositActionResult = { ok: true } | { ok: false; error: string };

export async function submitManualDeposit(input: {
  amount: number;
  receipt: string;
  bonusOptIn?: boolean;
}): Promise<DepositActionResult> {
  const receipt = normalizeMpesaReceipt(input.receipt);
  if (!isValidMpesaReceipt(receipt)) {
    return {
      ok: false,
      error: "Enter the M-Pesa receipt code from your SMS (e.g. QGH7XXXXX).",
    };
  }

  const minimum = minKesDeposit();
  const amount = input.amount;
  if (!Number.isInteger(amount) || amount < minimum || amount > MAX_DEPOSIT_KES) {
    return {
      ok: false,
      error: `Enter a whole amount between ${formatKes(minimum)} and ${formatKes(MAX_DEPOSIT_KES)}.`,
    };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { ok: false, error: "Sign in to submit a deposit." };
  }

  const { error } = await supabase.from("manual_deposits").insert({
    user_id: user.id,
    amount,
    credit_amount: usdFromKes(amount),
    mpesa_receipt: receipt,
    bonus_opt_in: input.bonusOptIn === true,
  });

  if (error) {
    if (error.code === "23505") {
      return { ok: false, error: "This receipt code has already been used." };
    }
    return {
      ok: false,
      error: "Could not submit the deposit. Please try again.",
    };
  }

  revalidatePath("/dashboard");
  revalidatePath("/admin/deposits");
  return { ok: true };
}

export async function approveDeposit(
  depositId: string,
): Promise<DepositActionResult> {
  if (!isUuid(depositId)) {
    return { ok: false, error: "Invalid deposit." };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("approve_manual_deposit", {
    p_deposit_id: depositId,
  });

  if (error) {
    return {
      ok: false,
      error:
        error.message.includes("Access denied")
          ? "You do not have admin access."
          : error.message || "Could not approve the deposit.",
    };
  }

  revalidatePath("/admin/deposits");
  revalidatePath("/dashboard");
  return { ok: true };
}

export async function rejectDeposit(
  depositId: string,
  reason?: string,
): Promise<DepositActionResult> {
  if (!isUuid(depositId)) {
    return { ok: false, error: "Invalid deposit." };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("reject_manual_deposit", {
    p_deposit_id: depositId,
    p_reason: reason ?? null,
  });

  if (error) {
    return {
      ok: false,
      error:
        error.message.includes("Access denied")
          ? "You do not have admin access."
          : error.message || "Could not reject the deposit.",
    };
  }

  revalidatePath("/admin/deposits");
  return { ok: true };
}

export async function resendDeposit(
  depositId: string,
): Promise<DepositActionResult> {
  if (!isUuid(depositId)) {
    return { ok: false, error: "Invalid deposit." };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("resend_manual_deposit", {
    p_deposit_id: depositId,
  });

  if (error) {
    if (error.code === "PGRST202" || /schema cache/i.test(error.message)) {
      return {
        ok: false,
        error: "Resending is not available yet. Please contact support.",
      };
    }
    return {
      ok: false,
      error: /only rejected/i.test(error.message)
        ? "This deposit is no longer rejected, so it cannot be resent."
        : error.message || "Could not resend the deposit.",
    };
  }

  revalidatePath("/dashboard");
  revalidatePath("/admin/deposits");
  return { ok: true };
}
