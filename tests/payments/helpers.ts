import { randomUUID } from "node:crypto";

import type { PaymentConfig } from "../../lib/payments/config";
import { silentLogger } from "../../lib/payments/logger";
import type { PaymentRepository } from "../../lib/payments/repository";
import type { CallbackEventInsert } from "../../lib/payments/repository";
import type {
  CreatePaymentRecord,
  FinalizeDepositOutcome,
  IdempotencyRecord,
  PayHeroGateway,
  PayHeroQueryResult,
  PayHeroStkPushResponse,
  Payment,
  PaymentTerminalPatch,
  StkPushRequest,
} from "../../lib/payments/types";

export const TEST_USERNAME = "test-api-username";
export const TEST_PASSWORD = "test-api-password";
export const TEST_CHANNEL_ID = 12345;

export function createTestConfig(
  overrides: Partial<PaymentConfig> = {},
): PaymentConfig {
  return {
    baseUrl: "https://backend.payhero.co.ke",
    auth: {
      mode: "basic",
      username: TEST_USERNAME,
      password: TEST_PASSWORD,
    },
    channelId: TEST_CHANNEL_ID,
    callbackUrl: "https://example.test/api/callbacks/payhero",
    callbackTimeoutSeconds: 60,
    ...overrides,
  };
}

export type DepositIntentState = {
  id: string;
  invoiceId: string;
  providerReference: string | null;
  amount: number;
  creditAmount: number;
  status: "pending" | "completed" | "failed" | "mismatch";
  receipt: string | null;
  failureReason: string | null;
};

export type CallbackEventState = {
  id: string;
  paymentId: string | null;
  externalReference: string | null;
  providerReference: string | null;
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
    providerReference: string | null;
    reason: string;
    accountRef?: string;
  }> = [];

  addIntent(input: {
    invoiceId: string;
    providerReference?: string | null;
    amount: number;
    creditAmount?: number;
    status?: DepositIntentState["status"];
  }): DepositIntentState {
    const intent: DepositIntentState = {
      id: randomUUID(),
      invoiceId: input.invoiceId,
      providerReference: input.providerReference ?? null,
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
      externalReference: input.externalReference,
      providerReference: null,
      phone: input.phone,
      amount: input.amount,
      accountRef: input.accountRef,
      description: input.description,
      status: "PENDING",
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
    if (payment && payment.providerReference === null) {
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

  async getPaymentByExternalReference(
    externalReference: string,
  ): Promise<Payment | null> {
    for (const payment of this.payments.values()) {
      if (payment.externalReference === externalReference) {
        return payment;
      }
    }
    return null;
  }

  async getPaymentByProviderReference(
    providerReference: string,
  ): Promise<Payment | null> {
    for (const payment of this.payments.values()) {
      if (payment.providerReference === providerReference) {
        return payment;
      }
    }
    return null;
  }

  async attachProviderReference(
    paymentId: string,
    providerReference: string,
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
          other.providerReference === providerReference,
      )
    ) {
      throw new Error("duplicate provider reference");
    }
    const updated: Payment = {
      ...payment,
      providerReference,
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
    providerReference: string | null,
    accountRef: string,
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
      const matchesReference =
        providerReference !== null &&
        intent.providerReference === providerReference;
      const matchesInvoice = intent.invoiceId === accountRef;
      if (
        (matchesReference || matchesInvoice) &&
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
    providerReference: string | null;
    receipt: string;
    amount: number;
    accountRef: string;
  }): Promise<FinalizeDepositOutcome> {
    let intent = [...this.intents.values()].find(
      (item) =>
        input.providerReference !== null &&
        item.providerReference === input.providerReference,
    );
    if (!intent) {
      intent = [...this.intents.values()].find(
        (item) => item.invoiceId === input.accountRef,
      );
    }
    if (!intent) {
      return "not_found";
    }
    if (intent.providerReference === null && input.providerReference) {
      intent.providerReference = input.providerReference;
    }
    if (intent.status === "completed") {
      return "already_completed";
    }
    if (intent.status === "mismatch") {
      return "mismatch";
    }
    if (Math.abs(intent.amount - input.amount) > 1) {
      intent.status = "mismatch";
      intent.failureReason = "Callback amount did not match the intent";
      return "mismatch";
    }
    intent.status = "completed";
    intent.receipt = input.receipt;
    intent.failureReason = null;
    this.creditCalls.push({
      intentId: intent.id,
      amount: intent.creditAmount,
      receipt: input.receipt,
    });
    return "completed";
  }

  async markDepositFailed(
    providerReference: string | null,
    reason: string,
    accountRef?: string,
  ): Promise<void> {
    this.markDepositFailedCalls.push({ providerReference, reason, accountRef });
    for (const intent of this.intents.values()) {
      const matchesReference =
        providerReference !== null &&
        intent.providerReference === providerReference;
      const matchesInvoice = Boolean(accountRef) && intent.invoiceId === accountRef;
      if ((matchesReference || matchesInvoice) && intent.status === "pending") {
        intent.status = "failed";
        intent.failureReason = reason;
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

export class FakePayHeroGateway implements PayHeroGateway {
  stkPushCalls: StkPushRequest[] = [];
  statusCalls: string[] = [];
  stkPushHandler: (input: StkPushRequest) => Promise<PayHeroStkPushResponse>;
  statusHandler: (reference: string) => Promise<PayHeroQueryResult>;

  constructor(
    handlers: {
      stkPush?: (input: StkPushRequest) => Promise<PayHeroStkPushResponse>;
      status?: (reference: string) => Promise<PayHeroQueryResult>;
    } = {},
  ) {
    let counter = 0;
    this.stkPushHandler =
      handlers.stkPush ??
      (async () => {
        counter += 1;
        return { reference: `PH-${counter}`, status: "QUEUED" };
      });
    this.statusHandler = handlers.status ?? (async () => ({ state: "PENDING" }));
  }

  async stkPush(input: StkPushRequest): Promise<PayHeroStkPushResponse> {
    this.stkPushCalls.push(input);
    return this.stkPushHandler(input);
  }

  async transactionStatus(reference: string): Promise<PayHeroQueryResult> {
    this.statusCalls.push(reference);
    return this.statusHandler(reference);
  }
}

export function makeServiceDeps(
  overrides: {
    config?: Partial<PaymentConfig>;
    payhero?: FakePayHeroGateway;
    repository?: InMemoryPaymentRepository;
    clock?: () => number;
  } = {},
) {
  const repository = overrides.repository ?? new InMemoryPaymentRepository();
  const payhero = overrides.payhero ?? new FakePayHeroGateway();
  const clock = overrides.clock ?? Date.now;
  return {
    config: createTestConfig(overrides.config),
    payhero,
    repository,
    clock,
    logger: silentLogger(),
  };
}

export function makeSuccessCallback(options: {
  externalReference: string;
  amount: number;
  receipt?: string;
  transactionReference?: string;
  channelId?: number;
}) {
  return {
    status: true,
    response: {
      Amount: options.amount,
      MPESA_Reference: options.receipt ?? "QGH7TEST01",
      Transaction_Reference:
        options.transactionReference ?? "TXN-QGH7TEST01",
      User_Reference: options.externalReference,
      Transaction_Date: "2026-12-27 12:30:45",
      Source: "M-Pesa",
      channel_id: options.channelId ?? TEST_CHANNEL_ID,
      fee: 0,
    },
    forward_url: "https://example.test/api/callbacks/payhero",
    sent_at: "2026-12-27T12:30:46.000Z",
  };
}

export function makeEmptyRefsSuccessCallback(options: {
  externalReference: string;
  amount: number;
}) {
  return {
    status: true,
    response: {
      Amount: options.amount,
      MPESA_Reference: "",
      Transaction_Reference: "",
      User_Reference: options.externalReference,
      Source: "M-Pesa",
      channel_id: TEST_CHANNEL_ID,
    },
  };
}

export function makeFailureCallback(options: {
  externalReference: string;
  amount: number;
}) {
  return {
    status: false,
    response: {
      Amount: options.amount,
      MPESA_Reference: "",
      Transaction_Reference: "",
      User_Reference: options.externalReference,
      Source: "M-Pesa",
      channel_id: TEST_CHANNEL_ID,
    },
  };
}
