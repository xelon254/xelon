"use server";

import { randomUUID } from "node:crypto";

import { minKesDeposit, usdFromKes } from "@/lib/currency";
import { PaymentError } from "@/lib/payments/errors";
import { getPaymentService } from "@/lib/payments/instance";
import { normalizeKenyanPhone } from "@/lib/payments/phone";
import { consumeRateLimit } from "@/lib/payments/rate-limit";
import type {
  DepositResult,
  DepositStatusResult,
} from "@/lib/services/types";
import { createClient } from "@/lib/supabase/server";
import {
  createServiceClient,
  SupabaseServiceConfigurationError,
} from "@/lib/supabase/service";

const MIN_AMOUNT = minKesDeposit();
const MAX_AMOUNT = 150_000;

const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const RATE_LIMIT_MAX_ATTEMPTS = 3;

const RECONCILE_FALLBACK_AFTER_MS = 15_000;
const RECONCILE_FALLBACK_INTERVAL_MS = 15_000;

// Best-effort throttle for the modal's missed-callback fallback. The durable
// background reconciler sweeps older PENDING payments independently.
const lastReconcileAttempt = new Map<string, number>();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function logEvent(
  level: "info" | "warn" | "error",
  event: string,
  fields: Record<string, unknown>,
): void {
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    event,
    ...fields,
  });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.info(line);
}

function mapStatusRow(row: Record<string, unknown>): DepositStatusResult {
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
        typeof row.failure_reason === "string" &&
        row.failure_reason.length > 0
          ? row.failure_reason
          : "Payment was not completed.",
    };
  }
  return { status: "pending" };
}

export async function initiateDeposit(input: {
  phone: string;
  amount: number;
}): Promise<DepositResult> {
  const phone = normalizeKenyanPhone(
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

  const limit = consumeRateLimit(`deposit:${user.id}`, {
    limit: RATE_LIMIT_MAX_ATTEMPTS,
    windowMs: RATE_LIMIT_WINDOW_MS,
  });
  if (!limit.allowed) {
    logEvent("warn", "deposit.rate_limited", {
      userIdPrefix: user.id.slice(0, 8),
      retryAfterSeconds: limit.retryAfterSeconds,
    });
    return { ok: false, reason: "DARAJA_ERROR" };
  }

  const invoiceId = `dep_${user.id.slice(0, 8)}_${Date.now()}_${randomUUID().slice(0, 8)}`;

  let service: ReturnType<typeof createServiceClient>;
  let paymentService: ReturnType<typeof getPaymentService>;
  try {
    service = createServiceClient();
    paymentService = getPaymentService();
  } catch (error) {
    if (
      (error instanceof PaymentError && error.code === "CONFIGURATION_ERROR") ||
      error instanceof SupabaseServiceConfigurationError
    ) {
      logEvent("warn", "deposit.payments_not_configured", {
        invoiceId,
        message: error.message,
      });
      return { ok: false, reason: "PAYMENTS_NOT_ENABLED" };
    }
    logEvent("error", "deposit.service_unavailable", {
      invoiceId,
      message: error instanceof Error ? error.message : "unknown error",
    });
    return { ok: false, reason: "UNKNOWN" };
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
    logEvent("error", "deposit.intent_insert_failed", {
      invoiceId,
      message: insertError.message,
    });
    return { ok: false, reason: "UNKNOWN" };
  }

  try {
    const result = await paymentService.initiateStkPush(
      {
        phone,
        amount: input.amount,
        accountRef: invoiceId,
        description: "Xelon deposit",
        idempotencyKey: invoiceId,
      },
      { userId: user.id, requestId: invoiceId },
    );

    const checkoutRequestId = result.payment.checkoutRequestId;
    if (!checkoutRequestId) {
      throw new PaymentError(
        "DARAJA_ERROR",
        502,
        "Daraja did not return a CheckoutRequestID.",
      );
    }

    // deposit_intents.checkout_request_id stores Daraja's CheckoutRequestID;
    // finalize_deposit matches on it and the callback/reconcile fallback can
    // also link through accountRef (invoiceId) if this write is missed.
    const { error: updateError } = await service
      .from("deposit_intents")
      .update({ checkout_request_id: checkoutRequestId })
      .eq("invoice_id", invoiceId);
    if (updateError) {
      logEvent("error", "deposit.checkout_id_store_failed", {
        invoiceId,
        checkoutRequestId,
        message: updateError.message,
      });
    }

    return {
      ok: true,
      invoiceId,
      checkoutRequestId,
    };
  } catch (error) {
    const failure =
      error instanceof PaymentError
        ? error
        : new PaymentError(
            "DARAJA_ERROR",
            502,
            "The STK Push request failed.",
          );
    logEvent("error", "deposit.stk_push_failed", {
      invoiceId,
      userIdPrefix: user.id.slice(0, 8),
      code: failure.code,
      message: failure.message,
    });
    await service
      .from("deposit_intents")
      .update({
        status: "failed",
        failure_reason: failure.message.slice(0, 500),
      })
      .eq("invoice_id", invoiceId)
      .eq("status", "pending");

    if (failure.code === "CONFIGURATION_ERROR") {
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

  const selectColumns =
    "status, mpesa_receipt, failure_reason, checkout_request_id, amount, created_at";

  const { data, error } = await supabase
    .from("deposit_intents")
    .select(selectColumns)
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

  const mapped = mapStatusRow(row);
  if (mapped.status !== "pending") {
    return mapped;
  }

  const checkoutRequestId =
    typeof row.checkout_request_id === "string"
      ? row.checkout_request_id
      : "";
  if (!checkoutRequestId) {
    return mapped;
  }

  const now = Date.now();
  const createdAt =
    typeof row.created_at === "string" ? Date.parse(row.created_at) : NaN;
  const lastAttempt = lastReconcileAttempt.get(checkoutRequestId) ?? 0;
  const eligible =
    Number.isFinite(createdAt) &&
    now - createdAt >= RECONCILE_FALLBACK_AFTER_MS &&
    now - lastAttempt >= RECONCILE_FALLBACK_INTERVAL_MS;
  if (!eligible) {
    return mapped;
  }

  lastReconcileAttempt.set(checkoutRequestId, now);
  if (lastReconcileAttempt.size > 500) {
    for (const [key, timestamp] of lastReconcileAttempt) {
      if (now - timestamp > 30 * 60 * 1000) {
        lastReconcileAttempt.delete(key);
      }
    }
  }

  try {
    const paymentService = getPaymentService();
    await paymentService.reconcileByCheckoutRequestId(checkoutRequestId, {
      requestId: invoiceId,
    });
  } catch (error) {
    logEvent("warn", "deposit.reconcile_fallback_failed", {
      invoiceId,
      checkoutRequestId,
      code: error instanceof PaymentError ? error.code : "UNKNOWN",
      message: error instanceof Error ? error.message : "unknown error",
    });
    return mapped;
  }

  const { data: refreshed, error: refreshError } = await supabase
    .from("deposit_intents")
    .select(selectColumns)
    .eq("invoice_id", invoiceId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (refreshError || !isRecord(refreshed)) {
    return mapped;
  }
  return mapStatusRow(refreshed);
}
