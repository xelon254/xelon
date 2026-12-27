import { randomUUID } from "node:crypto";

import type { PaymentConfig } from "../../lib/payments/config";
import { silentLogger } from "../../lib/payments/logger";
import type { PaymentRepository } from "../../lib/payments/repository";
import type { CallbackEventInsert } from "../../lib/payments/repository";
import type {
  CreatePaymentRecord,
  DarajaGateway,
  DarajaQueryResult,
  DarajaStkPushResponse,
  FinalizeDepositOutcome,
  IdempotencyRecord,
  Payment,
  PaymentTerminalPatch,
  StkPushRequest,
} from "../../lib/payments/types";

export const TEST_SHORTCODE = "174379";
export const TEST_PASSKEY = "test-passkey-value";
export const TEST_CONSUMER_KEY = "test-consumer-key";
export const TEST_CONSUMER_SECRET = "test-consumer-secret";

export function createTestConfig(
  overrides: Partial<PaymentConfig> = {},
): PaymentConfig {
  return {
    environment: "sandbox",
    baseUrl: "https://sandbox.safaricom.co.ke",
    consumerKey: TEST_CONSUMER_KEY,
    consumerSecret: TEST_CONSUMER_SECRET,
    shortcode: TEST_SHORTCODE,
    passkey: TEST_PASSKEY,
    callbackUrl: "https://example.test/api/callbacks/mpesa",
    transactionType: "CustomerBuyGoodsOnline",
    callbackTimeoutSeconds: 60,
    ...overrides,
  };
}

export type DepositIntentState = {
  id: string;
  invoiceId: string;
  checkoutRequestId: string | null;
  amount: number;
  creditAmount: number;
  status: "pending" | "completed" | "failed" | "mismatch";
  receipt: string | null;
  failureReason: string | null;
};

export type CallbackEventState = {
  id: string;
  paymentId: string | null;
  checkoutRequestId: string;
  payload: unknown;
  receivedAt: string;
  processedAt: string | null;
};

export class InMemoryPaymentRepository implements PaymentRepository {
  payments = new Map<string, Payment>();
  idempotency = new Map<string, IdempotencyRecord>();
  callbackEvents: CallbackEventState[] = [];
  intents = new Map<string, DepositIntentState>();
  creditCalls: Array<{ intentId: string; amount: number; receipt: string }> = [];
  markDepositFailedCalls: Array<{
    checkoutRequestId: string;
    reason: string;
    accountRef?: string;
  }> = [];

  addIntent(input: {
    invoiceId: string;
    checkoutRequestId?: string | null;
    amount: number;
    creditAmount?: number;
    status?: DepositIntentState["status"];
  }): DepositIntentState {
    const intent: DepositIntentState = {
      id: randomUUID(),
      invoiceId: input.invoiceId,
      checkoutRequestId: input.checkoutRequestId ?? null,
      amount: input.amount,
      creditAmount: input.creditAmount ?? input.amount / 129,
      status: input.status ?? "pending",
      receipt: null,
      failureReason: null,
    };
    this.intents.set(intent.id, intent);
    return intent;
  }

  async createPayment(input: CreatePaymentRecord): Promise<Payment> {
    const payment: Payment = {
      id: randomUUID(),
      userId: input.userId,
      merchantRequestId: null,
      checkoutRequestId: null,
      phone: input.phone,
      amount: input.amount,
      accountRef: input.accountRef,
      description: input.description,
      status: "PENDING",
      resultCode: null,
      resultDesc: null,
      mpesaReceipt: null,
      rawCallback: null,
      createdAt: input.createdAt,
      updatedAt: input.createdAt,
    };
    this.payments.set(payment.id, payment);
    return payment;
  }

  async deletePaymentIfUnclaimed(paymentId: string): Promise<void> {
    const payment = this.payments.get(paymentId);
    if (payment && payment.checkoutRequestId === null) {
      this.payments.delete(paymentId);
    }
  }

  async reserveIdempotencyKey(
    key: string,
    requestHash: string,
    paymentId: string,
  ): Promise<boolean> {
    if (this.idempotency.has(key)) {
      return false;
    }
    this.idempotency.set(key, {
      key,
      requestHash,
      paymentId,
      createdAt: new Date().toISOString(),
    });
    return true;
  }

  async getIdempotencyRecord(key: string): Promise<IdempotencyRecord | null> {
    return this.idempotency.get(key) ?? null;
  }

  async getPayment(id: string): Promise<Payment | null> {
    return this.payments.get(id) ?? null;
  }

  async getPaymentByCheckoutRequestId(
    checkoutRequestId: string,
  ): Promise<Payment | null> {
    for (const payment of this.payments.values()) {
      if (payment.checkoutRequestId === checkoutRequestId) {
        return payment;
      }
    }
    return null;
  }

  async attachDarajaIds(
    paymentId: string,
    merchantRequestId: string,
    checkoutRequestId: string,
    updatedAt: string,
  ): Promise<Payment> {
    const payment = this.payments.get(paymentId);
    if (!payment) {
      throw new Error("payment not found");
    }
    if (
      [...this.payments.values()].some(
        (other) =>
          other.id !== paymentId &&
          other.checkoutRequestId === checkoutRequestId,
      )
    ) {
      throw new Error("duplicate checkout request id");
    }
    const updated: Payment = {
      ...payment,
      merchantRequestId,
      checkoutRequestId,
      updatedAt,
    };
    this.payments.set(paymentId, updated);
    return updated;
  }

  async updatePaymentIfPending(
    paymentId: string,
    patch: PaymentTerminalPatch,
  ): Promise<Payment | null> {
    const payment = this.payments.get(paymentId);
    if (!payment || payment.status !== "PENDING") {
      return null;
    }
    const updated: Payment = {
      ...payment,
      status: patch.status,
      resultCode: patch.resultCode,
      resultDesc: patch.resultDesc,
      mpesaReceipt: patch.mpesaReceipt,
      rawCallback: patch.rawCallback,
      updatedAt: patch.updatedAt,
    };
    this.payments.set(paymentId, updated);
    return updated;
  }

  async storeLateReceipt(
    paymentId: string,
    checkoutRequestId: string,
    receipt: string,
    updatedAt: string,
  ): Promise<void> {
    const payment = this.payments.get(paymentId);
    if (payment && payment.mpesaReceipt === null) {
      this.payments.set(paymentId, {
        ...payment,
        mpesaReceipt: receipt,
        updatedAt,
      });
    }
    for (const intent of this.intents.values()) {
      if (
        intent.checkoutRequestId === checkoutRequestId &&
        (intent.receipt === null || intent.receipt === "")
      ) {
        intent.receipt = receipt;
      }
    }
  }

  async insertCallbackEvent(input: CallbackEventInsert): Promise<string> {
    const event: CallbackEventState = {
      id: randomUUID(),
      ...input,
    };
    this.callbackEvents.push(event);
    return event.id;
  }

  async markCallbackEventProcessed(
    eventId: string,
    processedAt: string,
  ): Promise<void> {
    const event = this.callbackEvents.find((item) => item.id === eventId);
    if (event) {
      event.processedAt = processedAt;
    }
  }

  async finalizeDeposit(input: {
    checkoutRequestId: string;
    receipt: string;
    amount: number;
    accountRef: string;
  }): Promise<FinalizeDepositOutcome> {
    let intent = [...this.intents.values()].find(
      (item) => item.checkoutRequestId === input.checkoutRequestId,
    );
    if (!intent) {
      intent = [...this.intents.values()].find(
        (item) =>
          item.invoiceId === input.accountRef &&
          item.checkoutRequestId === null,
      );
      if (!intent) {
        return "not_found";
      }
      intent.checkoutRequestId = input.checkoutRequestId;
    }
    if (intent.status === "completed") {
      return "already_completed";
    }
    if (Math.abs(intent.amount - input.amount) > 1) {
      intent.status = "mismatch";
      intent.failureReason = "Callback amount did not match the intent";
      return "mismatch";
    }
    intent.status = "completed";
    intent.receipt = input.receipt;
    this.creditCalls.push({
      intentId: intent.id,
      amount: intent.creditAmount,
      receipt: input.receipt,
    });
    return "completed";
  }

  async markDepositFailed(
    checkoutRequestId: string,
    reason: string,
    accountRef?: string,
  ): Promise<void> {
    this.markDepositFailedCalls.push({ checkoutRequestId, reason, accountRef });
    for (const intent of this.intents.values()) {
      if (
        intent.checkoutRequestId === checkoutRequestId &&
        intent.status === "pending"
      ) {
        intent.status = "failed";
        intent.failureReason = reason;
      }
    }
    if (accountRef) {
      for (const intent of this.intents.values()) {
        if (
          intent.invoiceId === accountRef &&
          intent.checkoutRequestId === null &&
          intent.status === "pending"
        ) {
          intent.status = "failed";
          intent.failureReason = reason;
        }
      }
    }
  }

  async listPendingPaymentsOlderThan(
    cutoffIso: string,
    limit: number,
  ): Promise<Payment[]> {
    const cutoff = Date.parse(cutoffIso);
    return [...this.payments.values()]
      .filter(
        (payment) =>
          payment.status === "PENDING" && Date.parse(payment.createdAt) < cutoff,
      )
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
      .slice(0, limit);
  }
}

export class FakeDarajaGateway implements DarajaGateway {
  stkPushCalls: StkPushRequest[] = [];
  stkQueryCalls: string[] = [];
  stkPushHandler: (input: StkPushRequest) => Promise<DarajaStkPushResponse>;
  stkQueryHandler: (checkoutRequestId: string) => Promise<DarajaQueryResult>;

  constructor(
    handlers: {
      stkPush?: (input: StkPushRequest) => Promise<DarajaStkPushResponse>;
      stkQuery?: (checkoutRequestId: string) => Promise<DarajaQueryResult>;
    } = {},
  ) {
    let counter = 0;
    this.stkPushHandler =
      handlers.stkPush ??
      (async () => {
        counter += 1;
        return {
          merchantRequestId: `MERCHANT-${counter}`,
          checkoutRequestId: `CHECKOUT-${counter}`,
          responseCode: "0",
          responseDescription: "Success. Request accepted for processing",
          customerMessage: "Success. Request accepted for processing",
        };
      });
    this.stkQueryHandler =
      handlers.stkQuery ??
      (async () => ({
        state: "PENDING",
      }));
  }

  async stkPush(input: StkPushRequest): Promise<DarajaStkPushResponse> {
    this.stkPushCalls.push(input);
    return this.stkPushHandler(input);
  }

  async stkQuery(checkoutRequestId: string): Promise<DarajaQueryResult> {
    this.stkQueryCalls.push(checkoutRequestId);
    return this.stkQueryHandler(checkoutRequestId);
  }
}

export function makeServiceDeps(
  overrides: {
    config?: Partial<PaymentConfig>;
    daraja?: FakeDarajaGateway;
    repository?: InMemoryPaymentRepository;
    clock?: () => number;
  } = {},
) {
  const repository = overrides.repository ?? new InMemoryPaymentRepository();
  const daraja = overrides.daraja ?? new FakeDarajaGateway();
  const clock = overrides.clock ?? Date.now;
  return {
    config: createTestConfig(overrides.config),
    daraja,
    repository,
    clock,
    logger: silentLogger(),
  };
}

export function makeSuccessCallback(options: {
  merchantRequestId: string;
  checkoutRequestId: string;
  amount: number;
  receipt?: string;
  phone?: number;
}) {
  return {
    Body: {
      stkCallback: {
        MerchantRequestID: options.merchantRequestId,
        CheckoutRequestID: options.checkoutRequestId,
        ResultCode: 0,
        ResultDesc: "The process has been successfully completed.",
        CallbackMetadata: {
          Item: [
            { Name: "Amount", Value: options.amount },
            { Name: "MpesaReceiptNumber", Value: options.receipt ?? "QGH7TEST01" },
            { Name: "Balance", Value: "0.00" },
            { Name: "TransactionDate", Value: 20261227123045 },
            { Name: "PhoneNumber", Value: options.phone ?? 254712345678 },
          ],
        },
      },
    },
  };
}

export function makeFailureCallback(options: {
  merchantRequestId: string;
  checkoutRequestId: string;
  resultCode: number;
  resultDesc?: string;
}) {
  return {
    Body: {
      stkCallback: {
        MerchantRequestID: options.merchantRequestId,
        CheckoutRequestID: options.checkoutRequestId,
        ResultCode: options.resultCode,
        ResultDesc:
          options.resultDesc ??
          "The user cancelled the request by pressing cancel button",
      },
    },
  };
}
