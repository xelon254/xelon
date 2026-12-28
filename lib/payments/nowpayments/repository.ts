import type { SupabaseClient } from "@supabase/supabase-js";

import { normalizeDecimal } from "./decimal";
import type {
  AttachProviderPaymentInput,
  CreateCryptoOrderInput,
  CreateWebhookEventInput,
  CryptoOrder,
  CryptoOrderStatus,
  CryptoWebhookEvent,
  FulfillCryptoOrderInput,
  FulfillCryptoOrderOutcome,
  MarkFinalStatusInput,
  MarkReviewInput,
  NowPaymentsRepository,
  ProviderStatusUpdateInput,
  WebhookEventCreateResult,
} from "./types";

const ORDER_STATUSES: CryptoOrderStatus[] = [
  "pending",
  "paid",
  "partially_paid",
  "review",
  "failed",
  "expired",
  "refunded",
  "cancelled",
];

const FULFILL_OUTCOMES: FulfillCryptoOrderOutcome[] = [
  "paid",
  "already_paid",
  "amount_mismatch",
  "payment_mismatch",
  "not_finished",
  "not_found",
  "not_payable",
  "profile_missing",
];

const IDENTIFIER_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function requireString(row: Record<string, unknown>, key: string): string {
  const value = readString(row[key]);
  if (!value) {
    throw new Error(`nowpayments: row is missing ${key}`);
  }
  return value;
}

function readTimestamp(value: unknown, fallback: string): string {
  if (typeof value === "string" && value.length > 0) {
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) {
      return new Date(parsed).toISOString();
    }
  }
  return fallback;
}

function readTimestampOrNull(value: unknown): string | null {
  if (typeof value === "string" && value.length > 0) {
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) {
      return new Date(parsed).toISOString();
    }
  }
  return null;
}

function readDecimal(
  value: unknown,
  maxFractionDigits: number,
  key: string,
): string {
  const normalized = normalizeDecimal(value, maxFractionDigits);
  if (normalized === null) {
    throw new Error(`nowpayments: row has an invalid ${key}`);
  }
  return normalized;
}

function readDecimalOrNull(
  value: unknown,
  maxFractionDigits: number,
  key: string,
): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  const normalized = normalizeDecimal(value, maxFractionDigits);
  if (normalized === null) {
    throw new Error(`nowpayments: row has an invalid ${key}`);
  }
  return normalized;
}

function mapOrder(value: unknown): CryptoOrder {
  if (!isRecord(value)) {
    throw new Error("nowpayments: order row was not an object");
  }
  const statusRaw = readString(value.status);
  if (!statusRaw || !ORDER_STATUSES.includes(statusRaw as CryptoOrderStatus)) {
    throw new Error("nowpayments: order row has an invalid status");
  }
  const createdAt = readTimestamp(value.created_at, new Date(0).toISOString());
  const providerStatus = readString(value.provider_status);
  const paymentId =
    typeof value.payment_id === "number"
      ? String(value.payment_id)
      : readString(value.payment_id);
  return {
    id: requireString(value, "id"),
    orderId: requireString(value, "order_id"),
    userId: requireString(value, "user_id"),
    status: statusRaw as CryptoOrderStatus,
    providerStatus,
    priceAmount: readDecimal(value.price_amount, 2, "price_amount"),
    priceCurrency: readString(value.price_currency)?.toLowerCase() ?? "usd",
    expectedAmount: readDecimalOrNull(
      value.expected_amount,
      12,
      "expected_amount",
    ),
    payCurrency: requireString(value, "pay_currency").toLowerCase(),
    paymentId,
    payAddress: readString(value.pay_address),
    validUntil: readTimestampOrNull(value.valid_until),
    actuallyPaid: readDecimalOrNull(value.actually_paid, 12, "actually_paid"),
    actuallyPaidAtFiat: readDecimalOrNull(
      value.actually_paid_at_fiat,
      2,
      "actually_paid_at_fiat",
    ),
    outcomeAmount: readDecimalOrNull(value.outcome_amount, 12, "outcome_amount"),
    outcomeCurrency: readString(value.outcome_currency),
    creditedAmount: readDecimalOrNull(
      value.credited_amount,
      2,
      "credited_amount",
    ),
    creditedAt: readTimestampOrNull(value.credited_at),
    reviewReason: readString(value.review_reason),
    failureReason: readString(value.failure_reason),
    createdAt,
    updatedAt: readTimestamp(value.updated_at, createdAt),
    paidAt: readTimestampOrNull(value.paid_at),
  };
}

function mapWebhookEvent(value: unknown): CryptoWebhookEvent {
  if (!isRecord(value)) {
    throw new Error("nowpayments: webhook event row was not an object");
  }
  const receivedAt = readTimestamp(
    value.received_at,
    new Date(0).toISOString(),
  );
  return {
    id: requireString(value, "id"),
    idempotencyKey: requireString(value, "idempotency_key"),
    paymentId: readString(value.payment_id),
    orderId: readString(value.order_id),
    paymentStatus: readString(value.payment_status),
    rawPayloadHash: requireString(value, "raw_payload_hash"),
    payload: value.payload ?? null,
    outcome: readString(value.outcome),
    processingError: readString(value.processing_error),
    receivedAt,
    processedAt: readTimestampOrNull(value.processed_at),
  };
}

function providerFields(input: ProviderStatusUpdateInput) {
  return {
    provider_status: input.providerStatus,
    actually_paid: input.actuallyPaid,
    actually_paid_at_fiat: input.actuallyPaidAtFiat,
    outcome_amount: input.outcomeAmount,
    outcome_currency: input.outcomeCurrency,
    updated_at: input.updatedAt,
  };
}

export class SupabaseNowPaymentsRepository implements NowPaymentsRepository {
  private readonly supabase: SupabaseClient;

  constructor(supabase: SupabaseClient) {
    this.supabase = supabase;
  }

  async createOrder(input: CreateCryptoOrderInput): Promise<CryptoOrder> {
    const { data, error } = await this.supabase
      .from("orders")
      .insert({
        order_id: input.orderId,
        user_id: input.userId,
        provider: "nowpayments",
        status: "pending",
        price_amount: input.priceAmount,
        price_currency: input.priceCurrency,
        pay_currency: input.payCurrency,
        created_at: input.createdAt,
        updated_at: input.createdAt,
      })
      .select("*")
      .single();
    if (error) {
      throw new Error(`nowpayments order insert failed: ${error.message}`);
    }
    return mapOrder(data);
  }

  async attachProviderPayment(
    input: AttachProviderPaymentInput,
  ): Promise<CryptoOrder> {
    const { data, error } = await this.supabase
      .from("orders")
      .update({
        payment_id: input.paymentId,
        pay_address: input.payAddress,
        expected_amount: input.expectedAmount,
        provider_status: input.providerStatus,
        valid_until: input.validUntil,
        updated_at: input.updatedAt,
      })
      .eq("order_id", input.orderId)
      .eq("status", "pending")
      .is("payment_id", null)
      .select("*")
      .maybeSingle();
    if (error) {
      throw new Error(`nowpayments order attach failed: ${error.message}`);
    }
    if (!data) {
      throw new Error("nowpayments order could not be attached");
    }
    return mapOrder(data);
  }

  async markOrderFailed(
    orderId: string,
    reason: string,
    updatedAt: string,
  ): Promise<void> {
    const { error } = await this.supabase
      .from("orders")
      .update({
        status: "failed",
        failure_reason: reason.slice(0, 200),
        updated_at: updatedAt,
      })
      .eq("order_id", orderId)
      .eq("status", "pending");
    if (error) {
      throw new Error(`nowpayments order failure update failed: ${error.message}`);
    }
  }

  async getOrderForUser(
    userId: string,
    identifier: string,
  ): Promise<CryptoOrder | null> {
    if (!IDENTIFIER_PATTERN.test(identifier)) {
      return null;
    }
    const { data, error } = await this.supabase
      .from("orders")
      .select("*")
      .eq("user_id", userId)
      .or(`order_id.eq.${identifier},payment_id.eq.${identifier}`)
      .maybeSingle();
    if (error) {
      throw new Error(`nowpayments order lookup failed: ${error.message}`);
    }
    return data ? mapOrder(data) : null;
  }

  async getOrderByOrderId(orderId: string): Promise<CryptoOrder | null> {
    const { data, error } = await this.supabase
      .from("orders")
      .select("*")
      .eq("order_id", orderId)
      .maybeSingle();
    if (error) {
      throw new Error(`nowpayments order lookup failed: ${error.message}`);
    }
    return data ? mapOrder(data) : null;
  }

  async recordPendingStatus(input: ProviderStatusUpdateInput): Promise<void> {
    const { error } = await this.supabase
      .from("orders")
      .update(providerFields(input))
      .eq("order_id", input.orderId)
      .in("status", ["pending", "partially_paid"]);
    if (error) {
      throw new Error(`nowpayments status update failed: ${error.message}`);
    }
  }

  async markPartialPayment(input: MarkReviewInput): Promise<void> {
    const { error } = await this.supabase
      .from("orders")
      .update({
        ...providerFields(input),
        status: "partially_paid",
        review_reason: input.reason.slice(0, 120),
      })
      .eq("order_id", input.orderId)
      .in("status", ["pending", "partially_paid"]);
    if (error) {
      throw new Error(`nowpayments partial update failed: ${error.message}`);
    }
  }

  async markReview(input: MarkReviewInput): Promise<void> {
    const { error } = await this.supabase
      .from("orders")
      .update({
        ...providerFields(input),
        status: "review",
        review_reason: input.reason.slice(0, 120),
      })
      .eq("order_id", input.orderId)
      .neq("status", "paid");
    if (error) {
      throw new Error(`nowpayments review update failed: ${error.message}`);
    }
  }

  async markFinalStatus(input: MarkFinalStatusInput): Promise<void> {
    const { error } = await this.supabase
      .from("orders")
      .update({
        ...providerFields(input),
        status: input.status,
        failure_reason: input.reason.slice(0, 200),
      })
      .eq("order_id", input.orderId)
      .in("status", ["pending", "partially_paid"]);
    if (error) {
      throw new Error(`nowpayments final status update failed: ${error.message}`);
    }
  }

  async fulfillOrder(
    input: FulfillCryptoOrderInput,
  ): Promise<FulfillCryptoOrderOutcome> {
    const { data, error } = await this.supabase.rpc("fulfill_crypto_order", {
      p_order_id: input.orderId,
      p_payment_id: input.paymentId,
      p_provider_status: input.providerStatus,
      p_actually_paid: input.actuallyPaid,
      p_actually_paid_at_fiat: input.actuallyPaidAtFiat,
      p_outcome_amount: input.outcomeAmount,
      p_outcome_currency: input.outcomeCurrency,
    });
    if (error) {
      throw new Error(`fulfill_crypto_order failed: ${error.message}`);
    }
    if (
      typeof data !== "string" ||
      !FULFILL_OUTCOMES.includes(data as FulfillCryptoOrderOutcome)
    ) {
      throw new Error("fulfill_crypto_order returned an unexpected outcome");
    }
    return data as FulfillCryptoOrderOutcome;
  }

  async createWebhookEvent(
    input: CreateWebhookEventInput,
  ): Promise<WebhookEventCreateResult> {
    const { data, error } = await this.supabase
      .from("webhook_events")
      .insert({
        provider: "nowpayments",
        idempotency_key: input.idempotencyKey,
        payment_id: input.paymentId,
        order_id: input.orderId,
        payment_status: input.paymentStatus,
        raw_payload_hash: input.rawPayloadHash,
        payload: input.payload,
        received_at: input.receivedAt,
      })
      .select("*")
      .single();
    if (!error && data) {
      return { event: mapWebhookEvent(data), created: true };
    }
    if (error?.code === "23505") {
      const { data: existing, error: lookupError } = await this.supabase
        .from("webhook_events")
        .select("*")
        .eq("idempotency_key", input.idempotencyKey)
        .maybeSingle();
      if (lookupError) {
        throw new Error(
          `nowpayments webhook event lookup failed: ${lookupError.message}`,
        );
      }
      if (!existing) {
        throw new Error("nowpayments webhook event conflict could not be loaded");
      }
      return { event: mapWebhookEvent(existing), created: false };
    }
    throw new Error(
      `nowpayments webhook event insert failed: ${error?.message ?? "unknown error"}`,
    );
  }

  async markWebhookEventProcessed(
    eventId: string,
    input: {
      processedAt: string;
      outcome: string;
      processingError?: string | null;
    },
  ): Promise<void> {
    const { error } = await this.supabase
      .from("webhook_events")
      .update({
        processed_at: input.processedAt,
        outcome: input.outcome.slice(0, 80),
        processing_error: input.processingError
          ? input.processingError.slice(0, 500)
          : null,
      })
      .eq("id", eventId);
    if (error) {
      throw new Error(`nowpayments webhook event update failed: ${error.message}`);
    }
  }
}
