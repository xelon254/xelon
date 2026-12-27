import type { SupabaseClient } from "@supabase/supabase-js";

import type {
  CreatePaymentRecord,
  FinalizeDepositOutcome,
  IdempotencyRecord,
  Payment,
  PaymentStatus,
  PaymentTerminalPatch,
} from "./types";

export type CallbackEventInsert = {
  paymentId: string | null;
  checkoutRequestId: string;
  payload: unknown;
  receivedAt: string;
  processedAt: string | null;
};

export type FinalizeDepositInput = {
  checkoutRequestId: string;
  receipt: string;
  amount: number;
  accountRef: string;
};

export interface PaymentRepository {
  createPayment(input: CreatePaymentRecord): Promise<Payment>;
  deletePaymentIfUnclaimed(paymentId: string): Promise<void>;
  reserveIdempotencyKey(
    key: string,
    requestHash: string,
    paymentId: string,
  ): Promise<boolean>;
  getIdempotencyRecord(key: string): Promise<IdempotencyRecord | null>;
  getPayment(id: string): Promise<Payment | null>;
  getPaymentByCheckoutRequestId(
    checkoutRequestId: string,
  ): Promise<Payment | null>;
  attachDarajaIds(
    paymentId: string,
    merchantRequestId: string,
    checkoutRequestId: string,
    updatedAt: string,
  ): Promise<Payment>;
  updatePaymentIfPending(
    paymentId: string,
    patch: PaymentTerminalPatch,
  ): Promise<Payment | null>;
  storeLateReceipt(
    paymentId: string,
    checkoutRequestId: string,
    receipt: string,
    updatedAt: string,
  ): Promise<void>;
  insertCallbackEvent(input: CallbackEventInsert): Promise<string>;
  markCallbackEventProcessed(
    eventId: string,
    processedAt: string,
  ): Promise<void>;
  finalizeDeposit(input: FinalizeDepositInput): Promise<FinalizeDepositOutcome>;
  markDepositFailed(
    checkoutRequestId: string,
    reason: string,
    accountRef?: string,
  ): Promise<void>;
  listPendingPaymentsOlderThan(
    cutoffIso: string,
    limit: number,
  ): Promise<Payment[]>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function requireString(row: Record<string, unknown>, key: string): string {
  const value = readString(row[key]);
  if (!value) {
    throw new Error(`payments: row is missing ${key}`);
  }
  return value;
}

function readNumberOrNull(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function readIso(value: unknown, fallback: string): string {
  if (typeof value === "string" && value.length > 0) {
    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) {
      return date.toISOString();
    }
  }
  return fallback;
}

const STATUSES: PaymentStatus[] = [
  "PENDING",
  "SUCCESS",
  "FAILED",
  "CANCELLED",
];

function mapPayment(value: unknown): Payment {
  if (!isRecord(value)) {
    throw new Error("payments: row was not an object");
  }
  const statusRaw = readString(value.status);
  if (!statusRaw || !STATUSES.includes(statusRaw as PaymentStatus)) {
    throw new Error("payments: row has an invalid status");
  }
  const amount = readNumberOrNull(value.amount);
  if (amount === null) {
    throw new Error("payments: row has an invalid amount");
  }
  const createdAt = readIso(value.created_at, new Date(0).toISOString());
  return {
    id: requireString(value, "id"),
    userId: readString(value.user_id),
    merchantRequestId: readString(value.merchant_request_id),
    checkoutRequestId: readString(value.checkout_request_id),
    phone: requireString(value, "phone"),
    amount,
    accountRef: requireString(value, "account_ref"),
    description: requireString(value, "description"),
    status: statusRaw as PaymentStatus,
    resultCode: readNumberOrNull(value.result_code),
    resultDesc: readString(value.result_desc),
    mpesaReceipt: readString(value.mpesa_receipt),
    rawCallback: value.raw_callback ?? null,
    createdAt,
    updatedAt: readIso(value.updated_at, createdAt),
  };
}

function mapIdempotencyRecord(value: unknown): IdempotencyRecord {
  if (!isRecord(value)) {
    throw new Error("idempotency_keys: row was not an object");
  }
  return {
    key: requireString(value, "key"),
    requestHash: requireString(value, "request_hash"),
    paymentId: requireString(value, "payment_id"),
    createdAt: readIso(value.created_at, new Date(0).toISOString()),
  };
}

const OUTCOMES: FinalizeDepositOutcome[] = [
  "completed",
  "already_completed",
  "mismatch",
  "not_found",
];

export class SupabasePaymentRepository implements PaymentRepository {
  private readonly supabase: SupabaseClient;

  constructor(supabase: SupabaseClient) {
    this.supabase = supabase;
  }

  async createPayment(input: CreatePaymentRecord): Promise<Payment> {
    const { data, error } = await this.supabase
      .from("payments")
      .insert({
        user_id: input.userId,
        phone: input.phone,
        amount: input.amount,
        account_ref: input.accountRef,
        description: input.description,
        status: "PENDING",
        created_at: input.createdAt,
        updated_at: input.createdAt,
      })
      .select("*")
      .single();
    if (error) throw new Error(`payments insert failed: ${error.message}`);
    return mapPayment(data);
  }

  async deletePaymentIfUnclaimed(paymentId: string): Promise<void> {
    const { error } = await this.supabase
      .from("payments")
      .delete()
      .eq("id", paymentId)
      .is("checkout_request_id", null);
    if (error) {
      throw new Error(`payments cleanup failed: ${error.message}`);
    }
  }

  async reserveIdempotencyKey(
    key: string,
    requestHash: string,
    paymentId: string,
  ): Promise<boolean> {
    const { error } = await this.supabase.from("idempotency_keys").insert({
      key,
      request_hash: requestHash,
      payment_id: paymentId,
    });
    if (!error) return true;
    if (error.code === "23505") return false;
    throw new Error(`idempotency key insert failed: ${error.message}`);
  }

  async getIdempotencyRecord(key: string): Promise<IdempotencyRecord | null> {
    const { data, error } = await this.supabase
      .from("idempotency_keys")
      .select("key, request_hash, payment_id, created_at")
      .eq("key", key)
      .maybeSingle();
    if (error) {
      throw new Error(`idempotency key lookup failed: ${error.message}`);
    }
    return data ? mapIdempotencyRecord(data) : null;
  }

  async getPayment(id: string): Promise<Payment | null> {
    const { data, error } = await this.supabase
      .from("payments")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    if (error) throw new Error(`payment lookup failed: ${error.message}`);
    return data ? mapPayment(data) : null;
  }

  async getPaymentByCheckoutRequestId(
    checkoutRequestId: string,
  ): Promise<Payment | null> {
    const { data, error } = await this.supabase
      .from("payments")
      .select("*")
      .eq("checkout_request_id", checkoutRequestId)
      .maybeSingle();
    if (error) {
      throw new Error(`payment lookup failed: ${error.message}`);
    }
    return data ? mapPayment(data) : null;
  }

  async attachDarajaIds(
    paymentId: string,
    merchantRequestId: string,
    checkoutRequestId: string,
    updatedAt: string,
  ): Promise<Payment> {
    const { data, error } = await this.supabase
      .from("payments")
      .update({
        merchant_request_id: merchantRequestId,
        checkout_request_id: checkoutRequestId,
        updated_at: updatedAt,
      })
      .eq("id", paymentId)
      .select("*")
      .single();
    if (error) {
      throw new Error(`payment Daraja id update failed: ${error.message}`);
    }
    return mapPayment(data);
  }

  async updatePaymentIfPending(
    paymentId: string,
    patch: PaymentTerminalPatch,
  ): Promise<Payment | null> {
    const { data, error } = await this.supabase
      .from("payments")
      .update({
        status: patch.status,
        result_code: patch.resultCode,
        result_desc: patch.resultDesc,
        mpesa_receipt: patch.mpesaReceipt,
        raw_callback: patch.rawCallback,
        updated_at: patch.updatedAt,
      })
      .eq("id", paymentId)
      .eq("status", "PENDING")
      .select("*")
      .maybeSingle();
    if (error) {
      throw new Error(`payment status update failed: ${error.message}`);
    }
    return data ? mapPayment(data) : null;
  }

  async storeLateReceipt(
    paymentId: string,
    checkoutRequestId: string,
    receipt: string,
    updatedAt: string,
  ): Promise<void> {
    const paymentUpdate = await this.supabase
      .from("payments")
      .update({ mpesa_receipt: receipt, updated_at: updatedAt })
      .eq("id", paymentId)
      .is("mpesa_receipt", null);
    if (paymentUpdate.error) {
      throw new Error(
        `payment receipt update failed: ${paymentUpdate.error.message}`,
      );
    }

    for (const filter of ["null", ""] as const) {
      const query = this.supabase
        .from("deposit_intents")
        .update({ mpesa_receipt: receipt })
        .eq("checkout_request_id", checkoutRequestId);
      const { error } =
        filter === "null"
          ? await query.is("mpesa_receipt", null)
          : await query.eq("mpesa_receipt", filter);
      if (error) {
        throw new Error(`deposit receipt update failed: ${error.message}`);
      }
    }
  }

  async insertCallbackEvent(input: CallbackEventInsert): Promise<string> {
    const { data, error } = await this.supabase
      .from("callback_events")
      .insert({
        payment_id: input.paymentId,
        checkout_request_id: input.checkoutRequestId,
        payload: input.payload,
        received_at: input.receivedAt,
        processed_at: input.processedAt,
      })
      .select("id")
      .single();
    if (error) {
      throw new Error(`callback event insert failed: ${error.message}`);
    }
    if (!isRecord(data) || typeof data.id !== "string") {
      throw new Error("callback event insert returned no id");
    }
    return data.id;
  }

  async markCallbackEventProcessed(
    eventId: string,
    processedAt: string,
  ): Promise<void> {
    const { error } = await this.supabase
      .from("callback_events")
      .update({ processed_at: processedAt })
      .eq("id", eventId);
    if (error) {
      throw new Error(`callback event update failed: ${error.message}`);
    }
  }

  async finalizeDeposit(
    input: FinalizeDepositInput,
  ): Promise<FinalizeDepositOutcome> {
    const first = await this.callFinalizeDeposit(input);
    if (first !== "not_found") {
      return first;
    }

    const { data, error } = await this.supabase
      .from("deposit_intents")
      .update({ checkout_request_id: input.checkoutRequestId })
      .eq("invoice_id", input.accountRef)
      .is("checkout_request_id", null)
      .select("id");
    if (error) {
      throw new Error(`deposit intent link failed: ${error.message}`);
    }
    if (!Array.isArray(data) || data.length === 0) {
      return "not_found";
    }
    return this.callFinalizeDeposit(input);
  }

  private async callFinalizeDeposit(
    input: FinalizeDepositInput,
  ): Promise<FinalizeDepositOutcome> {
    const { data, error } = await this.supabase.rpc("finalize_deposit", {
      p_checkout_request_id: input.checkoutRequestId,
      p_receipt: input.receipt,
      p_amount: input.amount,
    });
    if (error) {
      throw new Error(`finalize_deposit failed: ${error.message}`);
    }
    if (typeof data !== "string" || !OUTCOMES.includes(data as FinalizeDepositOutcome)) {
      throw new Error("finalize_deposit returned an unexpected outcome");
    }
    return data as FinalizeDepositOutcome;
  }

  async markDepositFailed(
    checkoutRequestId: string,
    reason: string,
    accountRef?: string,
  ): Promise<void> {
    const failureReason = reason.slice(0, 500);
    const { error } = await this.supabase
      .from("deposit_intents")
      .update({
        status: "failed",
        failure_reason: failureReason,
      })
      .eq("checkout_request_id", checkoutRequestId)
      .eq("status", "pending");
    if (error) {
      throw new Error(`deposit intent failure update failed: ${error.message}`);
    }

    if (accountRef) {
      const { error: fallbackError } = await this.supabase
        .from("deposit_intents")
        .update({
          status: "failed",
          failure_reason: failureReason,
        })
        .eq("invoice_id", accountRef)
        .is("checkout_request_id", null)
        .eq("status", "pending");
      if (fallbackError) {
        throw new Error(
          `deposit intent failure fallback failed: ${fallbackError.message}`,
        );
      }
    }
  }

  async listPendingPaymentsOlderThan(
    cutoffIso: string,
    limit: number,
  ): Promise<Payment[]> {
    const { data, error } = await this.supabase
      .from("payments")
      .select("*")
      .eq("status", "PENDING")
      .lt("created_at", cutoffIso)
      .order("created_at", { ascending: true })
      .limit(limit);
    if (error) {
      throw new Error(`pending payments lookup failed: ${error.message}`);
    }
    return (data ?? []).map(mapPayment);
  }
}
