import { randomUUID } from "node:crypto";

import type { NowPaymentsConfig } from "../../lib/payments/nowpayments/config";
import { compareDecimals, decimalsEqual } from "../../lib/payments/nowpayments/decimal";
import { computeNowPaymentsSignature } from "../../lib/payments/nowpayments/signature";
import type {
  AttachProviderPaymentInput,
  CreateCryptoOrderInput,
  CreateProviderPaymentInput,
  CreateWebhookEventInput,
  CryptoOrder,
  CryptoWebhookEvent,
  FulfillCryptoOrderInput,
  FulfillCryptoOrderOutcome,
  MarkFinalStatusInput,
  MarkReviewInput,
  NowPaymentsGateway,
  NowPaymentsRepository,
  ProviderPayment,
  ProviderStatusUpdateInput,
  WebhookEventCreateResult,
} from "../../lib/payments/nowpayments/types";
import type { LogFields, Logger } from "../../lib/payments/types";

export const TEST_NOW = Date.parse("2026-12-29T12:00:00.000Z");
export const TEST_USER_ID = "00000000-0000-4000-8000-000000000001";
export const TEST_ORDER_ID = "ord_test_0001";
export const TEST_PAYMENT_ID = "np_payment_123";
export const TEST_PAY_ADDRESS = "TTestDepositAddress000000000000000001";
export const TEST_IPN_SECRET = "test-ipn-secret-not-real";
export const TEST_API_KEY = "test-api-key-not-real";

export function makeNowPaymentsConfig(
  overrides: Partial<NowPaymentsConfig> = {},
): NowPaymentsConfig {
  return {
    environment: "sandbox",
    baseUrl: "https://api-sandbox.nowpayments.io/v1",
    apiKey: TEST_API_KEY,
    ipnSecret: TEST_IPN_SECRET,
    ipnCallbackUrl: "https://example.test/api/webhooks/nowpayments",
    payCurrencies: ["usdttrc20", "usdc"],
    minUsd: 5,
    maxUsd: 10000,
    timeoutMs: 15000,
    ...overrides,
  };
}

export function makeIpnPayload(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    payment_id: TEST_PAYMENT_ID,
    payment_status: "finished",
    pay_address: TEST_PAY_ADDRESS,
    price_amount: 50,
    price_currency: "usd",
    pay_amount: 50.123456,
    actually_paid: 50.123456,
    actually_paid_at_fiat: 50,
    pay_currency: "usdttrc20",
    order_id: TEST_ORDER_ID,
    order_description: "Xelon Market deposit",
    outcome_amount: 50.123456,
    outcome_currency: "usdttrc20",
    created_at: "2026-12-29T11:59:00.000Z",
    updated_at: "2026-12-29T11:59:30.000Z",
    ...overrides,
  };
}

export function signIpnPayload(
  payload: Record<string, unknown>,
  secret: string = TEST_IPN_SECRET,
): string {
  return computeNowPaymentsSignature(payload, secret);
}

export function makeIpnRequest(
  payload: Record<string, unknown>,
  options: {
    secret?: string;
    signature?: string | null;
    rawBody?: string;
  } = {},
): { rawBody: string; signature: string | null } {
  const rawBody = options.rawBody ?? JSON.stringify(payload);
  const signature =
    options.signature === undefined
      ? signIpnPayload(payload, options.secret ?? TEST_IPN_SECRET)
      : options.signature;
  return { rawBody, signature };
}

export class InMemoryNowPaymentsRepository implements NowPaymentsRepository {
  orders = new Map<string, CryptoOrder>();
  events = new Map<string, CryptoWebhookEvent>();
  eventsByKey = new Map<string, string>();
  creditCalls: Array<{ userId: string; amount: number }> = [];

  private clone(order: CryptoOrder): CryptoOrder {
    return { ...order };
  }

  private withProviderFields(
    order: CryptoOrder,
    input: ProviderStatusUpdateInput,
  ): CryptoOrder {
    return {
      ...order,
      providerStatus: input.providerStatus,
      actuallyPaid: input.actuallyPaid,
      actuallyPaidAtFiat: input.actuallyPaidAtFiat,
      outcomeAmount: input.outcomeAmount,
      outcomeCurrency: input.outcomeCurrency,
      updatedAt: input.updatedAt,
    };
  }

  async createOrder(input: CreateCryptoOrderInput): Promise<CryptoOrder> {
    const order: CryptoOrder = {
      id: randomUUID(),
      orderId: input.orderId,
      userId: input.userId,
      status: "pending",
      providerStatus: null,
      priceAmount: input.priceAmount,
      priceCurrency: input.priceCurrency,
      expectedAmount: null,
      payCurrency: input.payCurrency,
      paymentId: null,
      payAddress: null,
      validUntil: null,
      actuallyPaid: null,
      actuallyPaidAtFiat: null,
      outcomeAmount: null,
      outcomeCurrency: null,
      creditedAmount: null,
      creditedAt: null,
      reviewReason: null,
      failureReason: null,
      createdAt: input.createdAt,
      updatedAt: input.createdAt,
      paidAt: null,
    };
    this.orders.set(order.orderId, order);
    return this.clone(order);
  }

  async attachProviderPayment(
    input: AttachProviderPaymentInput,
  ): Promise<CryptoOrder> {
    const order = this.orders.get(input.orderId);
    if (!order || order.status !== "pending" || order.paymentId !== null) {
      throw new Error("order could not be attached");
    }
    const updated: CryptoOrder = {
      ...order,
      paymentId: input.paymentId,
      payAddress: input.payAddress,
      expectedAmount: input.expectedAmount,
      providerStatus: input.providerStatus,
      validUntil: input.validUntil,
      updatedAt: input.updatedAt,
    };
    this.orders.set(input.orderId, updated);
    return this.clone(updated);
  }

  async markOrderFailed(
    orderId: string,
    reason: string,
    updatedAt: string,
  ): Promise<void> {
    const order = this.orders.get(orderId);
    if (!order || order.status !== "pending") return;
    this.orders.set(orderId, {
      ...order,
      status: "failed",
      failureReason: reason,
      updatedAt,
    });
  }

  async getOrderForUser(
    userId: string,
    identifier: string,
  ): Promise<CryptoOrder | null> {
    for (const order of this.orders.values()) {
      if (
        order.userId === userId &&
        (order.orderId === identifier || order.paymentId === identifier)
      ) {
        return this.clone(order);
      }
    }
    return null;
  }

  async getOrderByOrderId(orderId: string): Promise<CryptoOrder | null> {
    const order = this.orders.get(orderId);
    return order ? this.clone(order) : null;
  }

  async recordPendingStatus(input: ProviderStatusUpdateInput): Promise<void> {
    const order = this.orders.get(input.orderId);
    if (
      !order ||
      (order.status !== "pending" && order.status !== "partially_paid")
    ) {
      return;
    }
    this.orders.set(
      order.orderId,
      this.withProviderFields(order, input),
    );
  }

  async markPartialPayment(input: MarkReviewInput): Promise<void> {
    const order = this.orders.get(input.orderId);
    if (
      !order ||
      (order.status !== "pending" && order.status !== "partially_paid")
    ) {
      return;
    }
    this.orders.set(order.orderId, {
      ...this.withProviderFields(order, input),
      status: "partially_paid",
      reviewReason: input.reason,
    });
  }

  async markReview(input: MarkReviewInput): Promise<void> {
    const order = this.orders.get(input.orderId);
    if (!order || order.status === "paid") return;
    this.orders.set(order.orderId, {
      ...this.withProviderFields(order, input),
      status: "review",
      reviewReason: input.reason,
    });
  }

  async markFinalStatus(input: MarkFinalStatusInput): Promise<void> {
    const order = this.orders.get(input.orderId);
    if (
      !order ||
      (order.status !== "pending" && order.status !== "partially_paid")
    ) {
      return;
    }
    this.orders.set(order.orderId, {
      ...this.withProviderFields(order, input),
      status: input.status,
      failureReason: input.reason,
    });
  }

  async fulfillOrder(
    input: FulfillCryptoOrderInput,
  ): Promise<FulfillCryptoOrderOutcome> {
    const order = this.orders.get(input.orderId);
    if (!order) return "not_found";
    if (!order.paymentId || order.paymentId !== input.paymentId) {
      return "payment_mismatch";
    }
    if (order.status === "paid") return "already_paid";
    if (
      order.status === "review" ||
      order.status === "failed" ||
      order.status === "expired" ||
      order.status === "refunded" ||
      order.status === "cancelled"
    ) {
      return "not_payable";
    }
    if (input.providerStatus !== "finished") return "not_finished";
    if (!order.expectedAmount) {
      this.orders.set(order.orderId, {
        ...order,
        status: "review",
        providerStatus: input.providerStatus,
        actuallyPaid: input.actuallyPaid,
        reviewReason: "missing_expected_amount",
      });
      return "amount_mismatch";
    }
    if (
      !input.actuallyPaid ||
      !decimalsEqual(input.actuallyPaid, order.expectedAmount)
    ) {
      const comparison = input.actuallyPaid
        ? compareDecimals(input.actuallyPaid, order.expectedAmount)
        : null;
      this.orders.set(order.orderId, {
        ...order,
        status: "review",
        providerStatus: input.providerStatus,
        actuallyPaid: input.actuallyPaid,
        actuallyPaidAtFiat: input.actuallyPaidAtFiat,
        outcomeAmount: input.outcomeAmount,
        outcomeCurrency: input.outcomeCurrency,
        reviewReason: comparison === -1 ? "underpayment" : "amount_mismatch",
      });
      return "amount_mismatch";
    }
    const credited = Number(order.priceAmount);
    const paidAt = new Date(TEST_NOW).toISOString();
    this.orders.set(order.orderId, {
      ...order,
      status: "paid",
      providerStatus: input.providerStatus,
      actuallyPaid: input.actuallyPaid,
      actuallyPaidAtFiat: input.actuallyPaidAtFiat,
      outcomeAmount: input.outcomeAmount,
      outcomeCurrency: input.outcomeCurrency,
      creditedAmount: order.priceAmount,
      creditedAt: paidAt,
      paidAt,
      updatedAt: paidAt,
      reviewReason: null,
      failureReason: null,
    });
    this.creditCalls.push({ userId: order.userId, amount: credited });
    return "paid";
  }

  async createWebhookEvent(
    input: CreateWebhookEventInput,
  ): Promise<WebhookEventCreateResult> {
    const existingId = this.eventsByKey.get(input.idempotencyKey);
    if (existingId) {
      const existing = this.events.get(existingId);
      if (existing) {
        return { event: { ...existing }, created: false };
      }
    }
    const event: CryptoWebhookEvent = {
      id: randomUUID(),
      idempotencyKey: input.idempotencyKey,
      paymentId: input.paymentId,
      orderId: input.orderId,
      paymentStatus: input.paymentStatus,
      rawPayloadHash: input.rawPayloadHash,
      payload: input.payload,
      outcome: null,
      processingError: null,
      receivedAt: input.receivedAt,
      processedAt: null,
    };
    this.eventsByKey.set(input.idempotencyKey, event.id);
    this.events.set(event.id, event);
    return { event, created: true };
  }

  async markWebhookEventProcessed(
    eventId: string,
    input: {
      processedAt: string;
      outcome: string;
      processingError?: string | null;
    },
  ): Promise<void> {
    const entry = this.events.get(eventId);
    if (!entry) return;
    this.events.set(eventId, {
      ...entry,
      processedAt: input.processedAt,
      outcome: input.outcome,
      processingError: input.processingError ?? null,
    });
  }
}

export class FakeNowPaymentsGateway implements NowPaymentsGateway {
  calls: CreateProviderPaymentInput[] = [];
  handler: (input: CreateProviderPaymentInput) => Promise<ProviderPayment>;

  constructor(
    handler?: (input: CreateProviderPaymentInput) => Promise<ProviderPayment>,
  ) {
    this.handler =
      handler ??
      (async (input) => ({
        paymentId: TEST_PAYMENT_ID,
        payAddress: TEST_PAY_ADDRESS,
        payAmount: "50.123456",
        payCurrency: input.payCurrency,
        paymentStatus: "waiting",
        validUntil: "2026-12-29T13:00:00.000Z",
        priceAmount: input.priceAmount,
        priceCurrency: input.priceCurrency,
      }));
  }

  async createPayment(
    input: CreateProviderPaymentInput,
  ): Promise<ProviderPayment> {
    this.calls.push(input);
    return this.handler(input);
  }
}

export async function seedCryptoOrder(
  repository: InMemoryNowPaymentsRepository,
  overrides: Partial<{
    orderId: string;
    userId: string;
    priceAmount: string;
    payCurrency: string;
    payAmount: string;
    paymentId: string;
    payAddress: string;
  }> = {},
): Promise<CryptoOrder> {
  const orderId = overrides.orderId ?? TEST_ORDER_ID;
  const createdAt = new Date(TEST_NOW).toISOString();
  await repository.createOrder({
    orderId,
    userId: overrides.userId ?? TEST_USER_ID,
    priceAmount: overrides.priceAmount ?? "50",
    priceCurrency: "usd",
    payCurrency: overrides.payCurrency ?? "usdttrc20",
    createdAt,
  });
  return repository.attachProviderPayment({
    orderId,
    paymentId: overrides.paymentId ?? TEST_PAYMENT_ID,
    payAddress: overrides.payAddress ?? TEST_PAY_ADDRESS,
    expectedAmount: overrides.payAmount ?? "50.123456",
    providerStatus: "waiting",
    validUntil: "2026-12-29T13:00:00.000Z",
    updatedAt: createdAt,
  });
}

export function createCapturingLogger(): {
  logger: Logger;
  entries: Array<{ level: string; event: string; fields?: LogFields }>;
  serialized: () => string;
} {
  const entries: Array<{ level: string; event: string; fields?: LogFields }> =
    [];
  const push = (level: string, event: string, fields?: LogFields) => {
    entries.push({ level, event, fields });
  };
  return {
    logger: {
      info: (event, fields) => push("info", event, fields),
      warn: (event, fields) => push("warn", event, fields),
      error: (event, fields) => push("error", event, fields),
    },
    entries,
    serialized: () => JSON.stringify(entries),
  };
}
