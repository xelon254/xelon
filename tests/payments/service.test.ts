import { describe, expect, it } from "vitest";

import { PaymentService } from "../../lib/payments/service";
import { DarajaApiError, PaymentError } from "../../lib/payments/errors";
import {
  FakeDarajaGateway,
  InMemoryPaymentRepository,
  makeFailureCallback,
  makeServiceDeps,
  makeSuccessCallback,
} from "./helpers";

const VALID_REQUEST = {
  phone: "0712 345 678",
  amount: 100,
  accountRef: "INV-001",
  description: "Xelon deposit",
  idempotencyKey: "key-001",
};

function setup(overrides: Parameters<typeof makeServiceDeps>[0] = {}) {
  const deps = makeServiceDeps(overrides);
  const service = new PaymentService(deps);
  return { service, ...deps };
}

describe("initiateStkPush", () => {
  it("creates a PENDING payment, calls Daraja, and attaches the Daraja IDs", async () => {
    const { service, repository, daraja } = setup();

    const result = await service.initiateStkPush(VALID_REQUEST, {
      requestId: "req-1",
    });

    expect(result.replayed).toBe(false);
    expect(result.payment.status).toBe("PENDING");
    expect(result.payment.merchantRequestId).toBe("MERCHANT-1");
    expect(result.payment.checkoutRequestId).toBe("CHECKOUT-1");
    expect(result.payment.phone).toBe("254712345678");
    expect(result.payment.amount).toBe(100);
    expect(daraja.stkPushCalls).toEqual([
      {
        phone: "254712345678",
        amount: 100,
        accountRef: "INV-001",
        description: "Xelon deposit",
      },
    ]);
    expect(repository.payments.size).toBe(1);
    expect(repository.idempotency.get("key-001")?.paymentId).toBe(
      result.payment.id,
    );
  });

  it("replays the existing payment for the same key and payload", async () => {
    const { service, repository, daraja } = setup();

    const first = await service.initiateStkPush(VALID_REQUEST);
    const second = await service.initiateStkPush({
      ...VALID_REQUEST,
      phone: "+254712345678",
    });

    expect(second.replayed).toBe(true);
    expect(second.payment.id).toBe(first.payment.id);
    expect(second.payment.checkoutRequestId).toBe("CHECKOUT-1");
    expect(daraja.stkPushCalls).toHaveLength(1);
    expect(repository.payments.size).toBe(1);
  });

  it("returns 409 for the same key with a different payload", async () => {
    const { service, repository, daraja } = setup();

    await service.initiateStkPush(VALID_REQUEST);

    await expect(
      service.initiateStkPush({ ...VALID_REQUEST, amount: 200 }),
    ).rejects.toMatchObject({
      code: "IDEMPOTENCY_CONFLICT",
      httpStatus: 409,
    });
    expect(daraja.stkPushCalls).toHaveLength(1);
    expect(repository.payments.size).toBe(1);
  });

  it("marks the payment FAILED and rethrows when Daraja rejects the STK Push", async () => {
    const failing = new FakeDarajaGateway({
      stkPush: async () => {
        throw new DarajaApiError(
          "Daraja rejected the STK Push request (HTTP 400): Bad Request - Invalid PhoneNumber",
          { providerStatus: 400, errorCode: "400.002.02" },
        );
      },
    });
    const { service, repository } = setup({ daraja: failing });

    await expect(service.initiateStkPush(VALID_REQUEST)).rejects.toBeInstanceOf(
      PaymentError,
    );

    const payment = [...repository.payments.values()][0];
    expect(payment.status).toBe("FAILED");
    expect(payment.resultDesc).toContain("Invalid PhoneNumber");
    expect(payment.checkoutRequestId).toBeNull();
  });

  it("does not retry STK Push after an ambiguous network failure", async () => {
    let calls = 0;
    const flaky = new FakeDarajaGateway({
      stkPush: async () => {
        calls += 1;
        throw new DarajaApiError("timed out", {
          httpStatus: 504,
          errorCode: "TIMEOUT",
          retryable: true,
          ambiguous: true,
        });
      },
    });
    const { service } = setup({ daraja: flaky });

    await expect(service.initiateStkPush(VALID_REQUEST)).rejects.toMatchObject({
      code: "DARAJA_ERROR",
    });
    expect(calls).toBe(1);
  });

  it("validates input before touching the repository or Daraja", async () => {
    const { service, repository, daraja } = setup();

    await expect(
      service.initiateStkPush({ ...VALID_REQUEST, phone: "123" }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR", httpStatus: 400 });
    expect(repository.payments.size).toBe(0);
    expect(daraja.stkPushCalls).toHaveLength(0);
  });
});

describe("handleCallback", () => {
  async function initiate(repository?: InMemoryPaymentRepository) {
    const repo = repository ?? new InMemoryPaymentRepository();
    const { service, daraja } = setup({ repository: repo });
    const result = await service.initiateStkPush(VALID_REQUEST);
    const intent = repo.addIntent({
      invoiceId: "INV-001",
      checkoutRequestId: result.payment.checkoutRequestId,
      amount: 100,
    });
    return { service, repository: repo, daraja, payment: result.payment, intent };
  }

  it("stores the receipt and marks a successful callback SUCCESS, crediting once", async () => {
    const { service, repository, payment, intent } = await initiate();

    const result = await service.handleCallback(
      makeSuccessCallback({
        merchantRequestId: payment.merchantRequestId ?? "",
        checkoutRequestId: payment.checkoutRequestId ?? "",
        amount: 100,
        receipt: "QGH7TEST01",
      }),
    );

    expect(result.outcome).toBe("success");
    expect(result.duplicate).toBe(false);
    expect(result.payment?.status).toBe("SUCCESS");
    expect(result.payment?.mpesaReceipt).toBe("QGH7TEST01");
    expect(result.payment?.resultCode).toBe(0);
    expect(result.payment?.rawCallback).not.toBeNull();
    expect(intent.status).toBe("completed");
    expect(intent.receipt).toBe("QGH7TEST01");
    expect(repository.creditCalls).toHaveLength(1);
    expect(repository.creditCalls[0]).toMatchObject({
      receipt: "QGH7TEST01",
      amount: 100 / 129,
    });
    expect(repository.callbackEvents).toHaveLength(1);
    expect(repository.callbackEvents[0].processedAt).not.toBeNull();
  });

  it("marks a failed callback FAILED and fails the deposit intent", async () => {
    const { service, repository, payment, intent } = await initiate();

    const result = await service.handleCallback(
      makeFailureCallback({
        merchantRequestId: payment.merchantRequestId ?? "",
        checkoutRequestId: payment.checkoutRequestId ?? "",
        resultCode: 1,
        resultDesc: "The balance is not sufficient to complete the transaction.",
      }),
    );

    expect(result.outcome).toBe("failed");
    expect(result.payment?.status).toBe("FAILED");
    expect(result.payment?.resultCode).toBe(1);
    expect(result.payment?.resultDesc).toContain("not sufficient");
    expect(intent.status).toBe("failed");
    expect(repository.creditCalls).toHaveLength(0);
    expect(repository.markDepositFailedCalls).toHaveLength(1);
    expect(repository.markDepositFailedCalls[0].accountRef).toBe("INV-001");
  });

  it("maps ResultCode 1032 to CANCELLED", async () => {
    const { service, payment, intent } = await initiate();

    const result = await service.handleCallback(
      makeFailureCallback({
        merchantRequestId: payment.merchantRequestId ?? "",
        checkoutRequestId: payment.checkoutRequestId ?? "",
        resultCode: 1032,
      }),
    );

    expect(result.outcome).toBe("cancelled");
    expect(result.payment?.status).toBe("CANCELLED");
    expect(intent.status).toBe("failed");
  });

  it("does not double-credit or reprocess a duplicate callback", async () => {
    const { service, repository, payment } = await initiate();
    const payload = makeSuccessCallback({
      merchantRequestId: payment.merchantRequestId ?? "",
      checkoutRequestId: payment.checkoutRequestId ?? "",
      amount: 100,
      receipt: "QGH7TEST01",
    });

    const first = await service.handleCallback(payload);
    const second = await service.handleCallback(payload);

    expect(first.outcome).toBe("success");
    expect(second.outcome).toBe("duplicate");
    expect(second.duplicate).toBe(true);
    expect(second.payment?.status).toBe("SUCCESS");
    expect(repository.creditCalls).toHaveLength(1);
    expect(repository.callbackEvents).toHaveLength(2);
    expect(
      repository.callbackEvents.every(
        (event) => event.processedAt !== null,
      ),
    ).toBe(true);
  });

  it("rejects a success callback whose amount does not match the payment", async () => {
    const { service, repository, payment, intent } = await initiate();

    const result = await service.handleCallback(
      makeSuccessCallback({
        merchantRequestId: payment.merchantRequestId ?? "",
        checkoutRequestId: payment.checkoutRequestId ?? "",
        amount: 50,
        receipt: "QGH7TEST02",
      }),
    );

    expect(result.outcome).toBe("failed");
    expect(result.payment?.status).toBe("FAILED");
    expect(result.payment?.mpesaReceipt).toBeNull();
    expect(intent.status).toBe("failed");
    expect(repository.creditCalls).toHaveLength(0);
  });

  it("rejects a callback with a mismatched MerchantRequestID", async () => {
    const { service, repository, payment, intent } = await initiate();

    const result = await service.handleCallback(
      makeSuccessCallback({
        merchantRequestId: "SOME-OTHER-MERCHANT",
        checkoutRequestId: payment.checkoutRequestId ?? "",
        amount: 100,
      }),
    );

    expect(result.outcome).toBe("ignored");
    expect(result.payment?.status).toBe("PENDING");
    expect(intent.status).toBe("pending");
    expect(repository.creditCalls).toHaveLength(0);
  });

  it("records unknown CheckoutRequestIDs without failing", async () => {
    const { service, repository } = await initiate();

    const result = await service.handleCallback(
      makeSuccessCallback({
        merchantRequestId: "MERCHANT-X",
        checkoutRequestId: "CHECKOUT-UNKNOWN",
        amount: 100,
      }),
    );

    expect(result.outcome).toBe("unknown_checkout");
    expect(repository.callbackEvents).toHaveLength(1);
    expect(repository.callbackEvents[0].paymentId).toBeNull();
    expect(repository.callbackEvents[0].processedAt).not.toBeNull();
  });

  it("rejects malformed callback payloads", async () => {
    const { service } = await initiate();

    await expect(service.handleCallback({ Body: {} })).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
      httpStatus: 400,
    });
  });
});

describe("reconciliation", () => {
  it("queries Daraja and completes a payment whose callback was missed", async () => {
    const query = new FakeDarajaGateway({
      stkQuery: async () => ({
        state: "SUCCESS",
        resultCode: 0,
        resultDesc: "The process has been successfully completed.",
        receipt: null,
      }),
    });
    const repository = new InMemoryPaymentRepository();
    const { service } = setup({ repository, daraja: query });
    const started = await service.initiateStkPush(VALID_REQUEST);
    const intent = repository.addIntent({
      invoiceId: "INV-001",
      checkoutRequestId: started.payment.checkoutRequestId,
      amount: 100,
    });

    const result = await service.reconcilePayment(started.payment.id);

    expect(query.stkQueryCalls).toEqual(["CHECKOUT-1"]);
    expect(result.changed).toBe(true);
    expect(result.queryState).toBe("SUCCESS");
    expect(result.payment.status).toBe("SUCCESS");
    expect(result.payment.mpesaReceipt).toBeNull();
    expect(intent.status).toBe("completed");
    expect(repository.creditCalls).toHaveLength(1);
  });

  it("keeps a payment PENDING while Daraja reports it is still processing", async () => {
    const query = new FakeDarajaGateway({
      stkQuery: async () => ({ state: "PENDING" }),
    });
    const { service, repository } = setup({ daraja: query });
    const started = await service.initiateStkPush(VALID_REQUEST);
    repository.addIntent({
      invoiceId: "INV-001",
      checkoutRequestId: started.payment.checkoutRequestId,
      amount: 100,
    });

    const result = await service.reconcilePayment(started.payment.id);

    expect(result.changed).toBe(false);
    expect(result.queryState).toBe("PENDING");
    expect(result.payment.status).toBe("PENDING");
    expect(repository.creditCalls).toHaveLength(0);
  });

  it("marks a reconciled failure FAILED and fails the deposit intent", async () => {
    const query = new FakeDarajaGateway({
      stkQuery: async () => ({
        state: "FAILED",
        resultCode: 1,
        resultDesc: "The balance is not sufficient.",
      }),
    });
    const repository = new InMemoryPaymentRepository();
    const { service } = setup({ repository, daraja: query });
    const started = await service.initiateStkPush(VALID_REQUEST);
    const intent = repository.addIntent({
      invoiceId: "INV-001",
      checkoutRequestId: started.payment.checkoutRequestId,
      amount: 100,
    });

    const result = await service.reconcilePayment(started.payment.id);

    expect(result.changed).toBe(true);
    expect(result.queryState).toBe("FAILED");
    expect(result.payment.status).toBe("FAILED");
    expect(intent.status).toBe("failed");
    expect(repository.creditCalls).toHaveLength(0);
  });

  it("returns a terminal payment without calling Daraja", async () => {
    const query = new FakeDarajaGateway();
    const { service, repository } = setup({ daraja: query });
    const started = await service.initiateStkPush(VALID_REQUEST);
    await service.handleCallback(
      makeSuccessCallback({
        merchantRequestId: started.payment.merchantRequestId ?? "",
        checkoutRequestId: started.payment.checkoutRequestId ?? "",
        amount: 100,
      }),
    );
    repository.addIntent({
      invoiceId: "INV-001",
      checkoutRequestId: started.payment.checkoutRequestId,
      amount: 100,
    });

    const result = await service.reconcilePayment(started.payment.id);

    expect(result.changed).toBe(false);
    expect(result.queryState).toBe("TERMINAL");
    expect(query.stkQueryCalls).toHaveLength(0);
  });

  it("fills a late receipt without crediting again", async () => {
    const query = new FakeDarajaGateway({
      stkQuery: async () => ({
        state: "SUCCESS",
        resultCode: 0,
        resultDesc: "Success",
        receipt: null,
      }),
    });
    const repository = new InMemoryPaymentRepository();
    const { service } = setup({ repository, daraja: query });
    const started = await service.initiateStkPush(VALID_REQUEST);
    const intent = repository.addIntent({
      invoiceId: "INV-001",
      checkoutRequestId: started.payment.checkoutRequestId,
      amount: 100,
    });

    await service.reconcilePayment(started.payment.id);
    expect(repository.creditCalls).toHaveLength(1);

    const late = await service.handleCallback(
      makeSuccessCallback({
        merchantRequestId: started.payment.merchantRequestId ?? "",
        checkoutRequestId: started.payment.checkoutRequestId ?? "",
        amount: 100,
        receipt: "QGH7LATE01",
      }),
    );

    expect(late.outcome).toBe("duplicate");
    expect(late.payment?.mpesaReceipt).toBe("QGH7LATE01");
    expect(intent.receipt).toBe("QGH7LATE01");
    expect(repository.creditCalls).toHaveLength(1);
  });

  it("sweeps only PENDING payments older than CALLBACK_TIMEOUT_SECONDS", async () => {
    let now = Date.parse("2026-12-27T12:00:00Z");
    const query = new FakeDarajaGateway({
      stkQuery: async (checkoutRequestId) =>
        checkoutRequestId === "CHECKOUT-1"
          ? {
              state: "SUCCESS",
              resultCode: 0,
              resultDesc: "Success",
              receipt: null,
            }
          : { state: "PENDING" },
    });
    const repository = new InMemoryPaymentRepository();
    const { service } = setup({
      repository,
      daraja: query,
      clock: () => now,
      config: { callbackTimeoutSeconds: 60 },
    });

    const old = await service.initiateStkPush({
      ...VALID_REQUEST,
      idempotencyKey: "key-old",
      accountRef: "INV-OLD",
    });
    repository.addIntent({
      invoiceId: "INV-OLD",
      checkoutRequestId: old.payment.checkoutRequestId,
      amount: 100,
    });

    now += 120_000;
    const fresh = await service.initiateStkPush({
      ...VALID_REQUEST,
      idempotencyKey: "key-fresh",
      accountRef: "INV-FRESH",
    });
    repository.addIntent({
      invoiceId: "INV-FRESH",
      checkoutRequestId: fresh.payment.checkoutRequestId,
      amount: 100,
    });

    const summary = await service.reconcileStalePayments();

    expect(summary).toEqual({
      checked: 1,
      updated: 1,
      pending: 0,
      skipped: 0,
      errors: 0,
      timeoutSeconds: 60,
    });
    expect(query.stkQueryCalls).toEqual(["CHECKOUT-1"]);
    expect(
      (await repository.getPayment(old.payment.id))?.status,
    ).toBe("SUCCESS");
    expect(
      (await repository.getPayment(fresh.payment.id))?.status,
    ).toBe("PENDING");
    expect(repository.creditCalls).toHaveLength(1);
  });

  it("skips old PENDING payments that never received a CheckoutRequestID", async () => {
    const repository = new InMemoryPaymentRepository();
    const { service } = setup({ repository });
    await repository.createPayment({
      userId: null,
      phone: "254712345678",
      amount: 100,
      accountRef: "INV-NO-ID",
      description: "Xelon deposit",
      createdAt: new Date(Date.now() - 10 * 60_000).toISOString(),
    });

    const summary = await service.reconcileStalePayments();

    expect(summary.checked).toBe(1);
    expect(summary.skipped).toBe(1);
    expect(summary.updated).toBe(0);
  });

  it("counts per-payment query errors without aborting the sweep", async () => {
    let now = Date.parse("2026-12-27T12:00:00Z");
    const query = new FakeDarajaGateway({
      stkQuery: async () => {
        throw new DarajaApiError("Daraja unavailable", {
          providerStatus: 503,
          retryable: true,
        });
      },
    });
    const repository = new InMemoryPaymentRepository();
    const { service } = setup({
      repository,
      daraja: query,
      clock: () => now,
    });
    await service.initiateStkPush(VALID_REQUEST);
    now += 120_000;

    const summary = await service.reconcileStalePayments();

    expect(summary.errors).toBe(1);
    expect(summary.updated).toBe(0);
    expect(query.stkQueryCalls).toHaveLength(1);
  });
});

describe("getPayment", () => {
  it("throws NOT_FOUND for unknown IDs", async () => {
    const { service } = setup();
    await expect(service.getPayment("missing")).rejects.toMatchObject({
      code: "NOT_FOUND",
      httpStatus: 404,
    });
  });
});
