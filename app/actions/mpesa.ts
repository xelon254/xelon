"use server";

import { randomUUID } from "node:crypto";

import { minKesDeposit, usdFromKes } from "@/lib/currency";
import {
  getZetuPayPayment,
  initiateZetuPayStkPush,
  zetuPayFailureReason,
} from "@/lib/zetupay/client";
import { ZetuPayConfigurationError } from "@/lib/zetupay/errors";
import type {
  DepositResult,
  DepositStatusResult,
} from "@/lib/services/types";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";

const MIN_AMOUNT = minKesDeposit();
const MAX_AMOUNT = 150_000;

const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const RATE_LIMIT_MAX_ATTEMPTS = 3;

// In-memory only: per-instance and lost on deploy. Move this to a shared
// store before production traffic.
const attemptsByUser = new Map<string, number[]>();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * Accepts 2547XXXXXXXX, 2541XXXXXXXX, 07XXXXXXXX and 01XXXXXXXX (spaces,
 * dashes, parentheses and a leading + are tolerated) and returns the
 * 254-prefixed form. Returns null for anything else.
 */
function normalizePhone(raw: string): string | null {
  const digits = raw.replace(/[\s\-().+]/g, "");
  if (!/^(?:254|0)[71]\d{8}$/.test(digits)) {
    return null;
  }
  return digits.startsWith("0") ? `254${digits.slice(1)}` : digits;
}

function isRateLimited(userId: string, now: number): boolean {
  const recent = (attemptsByUser.get(userId) ?? []).filter(
    (timestamp) => now - timestamp < RATE_LIMIT_WINDOW_MS,
  );
  attemptsByUser.set(userId, recent);
  return recent.length >= RATE_LIMIT_MAX_ATTEMPTS;
}

function recordAttempt(userId: string, now: number): void {
  const recent = (attemptsByUser.get(userId) ?? []).filter(
    (timestamp) => now - timestamp < RATE_LIMIT_WINDOW_MS,
  );
  recent.push(now);
  attemptsByUser.set(userId, recent);
}

function maskPhone(phone: string): string {
  return phone.replace(/(\d{3})\d+(\d{3})/, "$1****$2");
}

export async function initiateDeposit(input: {
  phone: string;
  amount: number;
}): Promise<DepositResult> {
  const phone = normalizePhone(
    typeof input.phone === "string" ? input.phone : "",
  );
  if (!phone) {
    return { ok: false, reason: "INVALID_PHONE" };
  }

  if (
    typeof input.amount !== "number" ||
    !Number.isInteger(input.amount) ||
    input.amount < MIN_AMOUNT ||
    input.amount > MAX_AMOUNT
  ) {
    return { ok: false, reason: "INVALID_AMOUNT" };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { ok: false, reason: "UNKNOWN" };
  }

  const now = Date.now();
  if (isRateLimited(user.id, now)) {
    console.warn(
      `[zetupay] deposit rate limit hit for user ${user.id.slice(0, 8)}`,
    );
    return { ok: false, reason: "DARAJA_ERROR" };
  }
  recordAttempt(user.id, now);

  const invoiceId = `dep_${user.id.slice(0, 8)}_${Date.now()}_${randomUUID().slice(0, 8)}`;

  let service: ReturnType<typeof createServiceClient>;
  try {
    service = createServiceClient();
  } catch (error) {
    console.error(
      `[zetupay] service client unavailable for ${invoiceId}: ${
        error instanceof Error ? error.message : "unknown error"
      }`,
    );
    return { ok: false, reason: "PAYMENTS_NOT_ENABLED" };
  }

  const { error: insertError } = await service.from("deposit_intents").insert({
    user_id: user.id,
    invoice_id: invoiceId,
    amount: input.amount,
    credit_amount: usdFromKes(input.amount),
    phone,
    status: "pending",
  });
  if (insertError) {
    console.error(
      `[zetupay] failed to create deposit intent ${invoiceId}: ${insertError.message}`,
    );
    return { ok: false, reason: "UNKNOWN" };
  }

  try {
    const result = await initiateZetuPayStkPush({
      amount: input.amount,
      phoneNumber: phone,
      reference: invoiceId,
      identifier: user.id,
      idempotencyKey: invoiceId,
    });

    // deposit_intents.checkout_request_id stores ZetuPay's paymentKey: the
    // status endpoint takes it and finalize_deposit matches on it.
    const { error: updateError } = await service
      .from("deposit_intents")
      .update({ checkout_request_id: result.paymentKey })
      .eq("invoice_id", invoiceId);
    if (updateError) {
      console.error(
        `[zetupay] failed to store paymentKey for ${invoiceId}: ${updateError.message}`,
      );
      await service
        .from("deposit_intents")
        .update({
          status: "failed",
          failure_reason: "Could not store payment key",
        })
        .eq("invoice_id", invoiceId);
      return { ok: false, reason: "UNKNOWN" };
    }

    return {
      ok: true,
      invoiceId,
      checkoutRequestId: result.paymentKey,
    };
  } catch (error) {
    const detail = error instanceof Error ? error.message : "unknown error";
    console.error(
      `[zetupay] STK push failed for ${invoiceId} (${maskPhone(phone)}): ${detail}`,
    );
    await service
      .from("deposit_intents")
      .update({ status: "failed", failure_reason: "STK push failed" })
      .eq("invoice_id", invoiceId);

    if (error instanceof ZetuPayConfigurationError) {
      return { ok: false, reason: "PAYMENTS_NOT_ENABLED" };
    }
    return { ok: false, reason: "DARAJA_ERROR" };
  }
}

/**
 * Poll target for the deposit modal. Scoped to the signed-in user, so one
 * account can never read another account's deposit intent.
 */
export async function checkDepositStatus(
  invoiceId: string,
): Promise<DepositStatusResult> {
  if (typeof invoiceId !== "string" || invoiceId.length === 0) {
    return { status: "not_found" };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { status: "not_found" };
  }

  const { data, error } = await supabase
    .from("deposit_intents")
    .select("status, mpesa_receipt, failure_reason, checkout_request_id, amount")
    .eq("invoice_id", invoiceId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (error || !data) {
    return { status: "not_found" };
  }

  const row: unknown = data;
  if (!isRecord(row)) {
    return { status: "not_found" };
  }

  const status = typeof row.status === "string" ? row.status : "";

  if (status === "completed") {
    return {
      status: "completed",
      receipt: typeof row.mpesa_receipt === "string" ? row.mpesa_receipt : "",
    };
  }
  if (status === "failed" || status === "mismatch") {
    return {
      status: "failed",
      reason:
        typeof row.failure_reason === "string" && row.failure_reason.length > 0
          ? row.failure_reason
          : "Payment was not completed.",
    };
  }

  // Fallback: if the success webhook was missed, ask ZetuPay directly. Failed
  // or cancelled prompts never send a webhook, so polling is also how the
  // modal learns about them.
  const paymentKey =
    typeof row.checkout_request_id === "string"
      ? row.checkout_request_id
      : "";
  if (status === "pending" && paymentKey) {
    try {
      const payment = await getZetuPayPayment(paymentKey);
      if (payment) {
        if (payment.status === "SUCCESS") {
          const receipt = payment.receiptNumber;
          const amount =
            payment.amount ?? Number(row.amount);
          if (receipt && Number.isFinite(amount)) {
            const service = createServiceClient();
            const { data: outcome, error: rpcError } = await service.rpc(
              "finalize_deposit",
              {
                p_checkout_request_id: paymentKey,
                p_receipt: receipt,
                p_amount: amount,
              },
            );
            if (rpcError) throw new Error(rpcError.message);
            if (outcome === "completed" || outcome === "already_completed") {
              return { status: "completed", receipt };
            }
            if (outcome === "mismatch") {
              return {
                status: "failed",
                reason: "Amount mismatch. Contact support.",
              };
            }
          } else {
            const service = createServiceClient();
            await service
              .from("deposit_intents")
              .update({
                status: "mismatch",
                failure_reason: "Payment confirmation was incomplete",
              })
              .eq("invoice_id", invoiceId);
            return {
              status: "failed",
              reason: "Payment confirmation was incomplete. Contact support.",
            };
          }
        } else if (
          ["FAILED", "CANCELLED", "EXPIRED"].includes(payment.status)
        ) {
          const reason = zetuPayFailureReason(payment);
          const service = createServiceClient();
          await service
            .from("deposit_intents")
            .update({
              status: "failed",
              failure_reason: reason.slice(0, 500),
            })
            .eq("invoice_id", invoiceId)
            .eq("status", "pending");
          return { status: "failed", reason };
        }
      }
    } catch (error) {
      // Keep pending on transient lookup errors; webhook/poll may still land.
      console.warn(
        `[zetupay] status lookup failed for ${invoiceId}: ${
          error instanceof Error ? error.message : "unknown error"
        }`,
      );
    }
  }

  return { status: "pending" };
}
