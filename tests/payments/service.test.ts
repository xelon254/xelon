import { describe, expect, it } from "vitest";

import { PaymentService } from "../../lib/payments/service";
import { PayHeroApiError, PaymentError } from "../../lib/payments/errors";
import {
  FakePayHeroGateway,
  InMemoryPaymentRepository,
  makeEmptyRefsSuccessCallback,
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
  it("creates a PENDING payment, calls PayHero, and attaches the provider reference", async () => {
    const { service, repository, payhero } = setup();

    const result = await service.initiateStkPush(VALID_REQUEST, {
      requestId: "req-1",
    });

    expect(result.replayed).toBe(false);
    expect(result.payment.status).toBe("PENDING");
    expect(result.payment.externalReference).toMatch(/^xel_[0-9a-f]{32}$/);
    expect(result.payment.providerReference).toBe("PH-1");
    expect(result.payment.phone).toBe("254712345678");
    expect(result.payment.amount).toBe(100);
    expect(payhero.stkPushCalls).toEqual([
      {
        phone: "254712345678",
        amount: 100,
        externalReference: result.payment.externalReference,
      },
    ]);
    expect(repository.payments.size).toBe(1);
    expect(repository.idempotency.get("key-001")?.paymentId).toBe(
      result.payment.id,
    );
  });

  it("replays the existing payment for the same key and payload", async () => {
    const { service, repository, payhero } = setup();

    const first = await service.initiateStkPush(VALID_REQUEST);
    const second = await service.initiateStkPush({
      ...VALID_REQUEST,
      phone: "+254712345678",
    });

    expect(second.replayed).toBe(true);
    expect(second.payment.id).toBe(first.payment.id);
    expect(second.payment.externalReference).toBe(
      first.payment.externalReference,
    );
    expect(second.payment.providerReference).toBe("PH-1");
    expect(payhero.stkPushCalls).toHaveLength(1);
    expect(repository.payments.size).toBe(1);
  });

  it("returns 409 for the same key with a different payload", async () => {
    const { service, repository, payhero } = setup();

    await service.initiateStkPush(VALID_REQUEST);

    await expect(
      service.initiateStkPush({ ...VALID_REQUEST, amount: 200 }),
    ).rejects.toMatchObject({
      code: "IDEMPOTENCY_CONFLICT",
      httpStatus: 409,
    });
    expect(payhero.stkPushCalls).toHaveLength(1);
    expect(repository.payments.size).toBe(1);
  });

  it("marks the payment FAILED when PayHero definitively rejects the STK Push", async () => {
    const failing = new FakePayHeroGateway({
      stkPush: async () => {
        throw new PayHeroApiError(
          "PayHero rejected the STK Push request (HTTP 400): Invalid PhoneNumber",
          {
            providerStatus: 400,
            errorCode: "invalid_phone",
            errorMessage: "Invalid PhoneNumber",
          },
        );
      },
    });
    const { service, repository } = setup({ payhero: failing });

    await expect(service.initiateStkPush(VALID_REQUEST)).rejects.toBeInstanceOf(
      PaymentError,
    );

    const payment = [...repository.payments.values()][0];
    expect(payment.status).toBe("FAILED");
    expect(payment.resultDesc).toContain("Invalid PhoneNumber");
    expect(payment.providerReference).toBeNull();
  });

  it("leaves an ambiguous STK Push PENDING without retrying", async () => {
    let calls = 0;
    const flaky = new FakePayHeroGateway({
      stkPush: async () => {
        calls += 1;
        throw new PayHeroApiError(
          "PayHero STK Push request timed out; no automatic retry was attempted.",
          {
            httpStatus: 504,
            errorCode: "TIMEOUT",
            retryable: true,
            ambiguous: true,
          },
        );
      },
    });
    const repository = new InMemoryPaymentRepository();
    const { service } = setup({ payhero: flaky, repository });

    await expect(service.initiateStkPush(VALID_REQUEST)).rejects.toMatchObject({
      code: "PAYHERO_ERROR",
    });
    expect(calls).toBe(1);
    const payment = [...repository.payments.values()][0];
    expect(payment.status).toBe("PENDING");
    expect(payment.providerReference).toBeNull();
  });

  it("still credits an ambiguous payment when a success callback arrives later", async () => {
    const flaky = new FakePayHeroGateway({
      stkPush: async () => {
        throw new PayHeroApiError("Network error", {
          httpStatus: 504,
          errorCode: "NETWORK_ERROR",
          retryable: true,
          ambiguous: true,
        });
      },
    });
    const repository = new InMemoryPaymentRepository();
    const { service } = setup({ payhero: flaky, repository });

    await expect(service.initiateStkPush(VALID_REQUEST)).rejects.toBeInstanceOf(
      PayHeroApiError,
    );
    const payment = [...repository.payments.values()][0];
    repository.addIntent({ invoiceId: "INV-001", amount: 100 });

    const callback = await service.handleCallback(
      makeSuccessCallback({
        externalReference: payment.externalReference ?? "",
        amount: 100,
        receipt: "QGH7AMBIG01",
      }),
    );

    expect(callback.outcome).toBe("success");
    expect(callback.payment?.status).toBe("SUCCESS");
    expect(callback.payment?.providerReference).toBeNull();
    expect(repository.creditCalls).toHaveLength(1);
  });

  it("treats a PayHero response missing its reference as ambiguous", async () => {
    const missing = new FakePayHeroGateway({
      stkPush: async () => ({ reference: "  ", status: "QUEUED" }),
    });
    const repository = new InMemoryPaymentRepository();
    const { service } = setup({ payhero: missing, repository });

    await expect(service.initiateStkPush(VALID_REQUEST)).rejects.toMatchObject({
      code: "PAYHERO_ERROR",
      details: { ambiguous: true },
    });
    const payment = [...repository.payments.values()][0];
    expect(payment.status).toBe("PENDING");
    expect(payment.providerReference).toBeNull();
  });

  it("validates input before touching the repository or PayHero", async () => {
    const { service, repository, payhero } = setup();

    await expect(
      service.initiateStkPush({ ...VALID_REQUEST, phone: "123" }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR", httpStatus: 400 });
    expect(repository.payments.size).toBe(0);
    expect(payhero.stkPushCalls).toHaveLength(0);
  });
});

describe("handleCallback", () => {
  async function initiate(repository?: InMemoryPaymentRepository) {
    const repo = repository ?? new InMemoryPaymentRepository();
    const { service, payhero } = setup({ repository: repo });
    const result = await service.initiateStkPush(VALID_REQUEST);
    const intent = repo.addIntent({
      invoiceId: "INV-001",
      providerReference: result.payment.providerReference,
      amount: 100,
    });
    return { service, repository: repo, payhero, payment: result.payment, intent };
  }

  it("stores the receipt and marks a successful callback SUCCESS, crediting once", async () => {
    const { service, repository, payment, intent } = await initiate();

    const result = await service.handleCallback(
      makeSuccessCallback({
        externalReference: payment.externalReference ?? "",
        amount: 100,
        receipt: "QGH7TEST01",
      }),
    );

    expect(result.outcome).toBe("success");
    expect(result.duplicate).toBe(false);
    expect(result.payment?.status).toBe("SUCCESS");
    expect(result.payment?.mpesaReceipt).toBe("QGH7TEST01");
    expect(result.payment?.rawCallback).not.toBeNull();
    expect(intent.status).toBe("completed");
    expect(intent.receipt).toBe("QGH7TEST01");
    expect(repository.creditCalls).toHaveLength(1);
    expect(repository.creditCalls[0]).toMatchObject({
      receipt: "QGH7TEST01",
      amount: 100 / 129,
    });
    expect(repository.callbackEvents).toHaveLength(1);
    expect(repository.callbackEvents[0].externalReference).toBe(
      payment.externalReference,
    );
    expect(repository.callbackEvents[0].providerReference).toBe("QGH7TEST01");
    expect(repository.callbackEvents[0].processedAt).not.toBeNull();
  });

  it("marks a failed callback FAILED and fails the deposit intent", async () => {
    const { service, repository, payment, intent } = await initiate();

    const result = await service.handleCallback(
      makeFailureCallback({
        externalReference: payment.externalReference ?? "",
        amount: 100,
      }),
    );

    expect(result.outcome).toBe("failed");
    expect(result.payment?.status).toBe("FAILED");
    expect(result.payment?.resultDesc).toBe("Payment was not completed.");
    expect(result.payment?.mpesaReceipt).toBeNull();
    expect(intent.status).toBe("failed");
    expect(repository.creditCalls).toHaveLength(0);
    expect(repository.markDepositFailedCalls).toHaveLength(1);
    expect(repository.markDepositFailedCalls[0]).toMatchObject({
      providerReference: "PH-1",
      accountRef: "INV-001",
    });
  });

  it("does not double-credit or reprocess a duplicate callback", async () => {
    const { service, repository, payment } = await initiate();
    const payload = makeSuccessCallback({
      externalReference: payment.externalReference ?? "",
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
        externalReference: payment.externalReference ?? "",
        amount: 50,
        receipt: "QGH7TEST02",
      }),
    );

    expect(result.outcome).toBe("failed");
    expect(result.payment?.status).toBe("FAILED");
    expect(result.payment?.mpesaReceipt).toBeNull();
    expect(result.payment?.resultDesc).toContain("Amount mismatch");
    expect(intent.status).toBe("failed");
    expect(repository.creditCalls).toHaveLength(0);
  });

  it("rejects a success callback with empty transaction references", async () => {
    const { service, repository, payment, intent } = await initiate();

    const result = await service.handleCallback(
      makeEmptyRefsSuccessCallback({
        externalReference: payment.externalReference ?? "",
        amount: 100,
      }),
    );

    expect(result.outcome).toBe("failed");
    expect(result.payment?.status).toBe("FAILED");
    expect(result.payment?.mpesaReceipt).toBeNull();
    expect(result.payment?.resultDesc).toContain("receipt");
    expect(intent.status).toBe("failed");
    expect(repository.creditCalls).toHaveLength(0);
  });

  it("records unknown external references without charging or failing", async () => {
    const { service, repository } = await initiate();

    const result = await service.handleCallback(
      makeSuccessCallback({
        externalReference: "xel_unknown",
        amount: 100,
      }),
    );

    expect(result.outcome).toBe("unknown_reference");
    expect(repository.callbackEvents).toHaveLength(1);
    expect(repository.callbackEvents[0].paymentId).toBeNull();
    expect(repository.callbackEvents[0].externalReference).toBe("xel_unknown");
    expect(repository.callbackEvents[0].processedAt).not.toBeNull();
    expect(repository.creditCalls).toHaveLength(0);
  });

  it("rejects malformed callback payloads", async () => {
    const { service } = await initiate();

    await expect(
      service.handleCallback({ status: true, response: {} }),
    ).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
      httpStatus: 400,
    });
    await expect(service.handleCallback({})).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
      httpStatus: 400,
    });
  });
});

describe("reconciliation", () => {
  it("queries PayHero and completes a payment whose callback was missed", async () => {
    const query = new FakePayHeroGateway({
      status: async () => ({
        state: "SUCCESS",
        resultDesc: "Payment completed.",
        receipt: "QGH7RECON1",
        amount: 100,
        externalReference: null,
      }),
    });
    const repository = new InMemoryPaymentRepository();
    const { service } = setup({ repository, payhero: query });
    const started = await service.initiateStkPush(VALID_REQUEST);
    const intent = repository.addIntent({
      invoiceId: "INV-001",
      providerReference: started.payment.providerReference,
      amount: 100,
    });

    const result = await service.reconcilePayment(started.payment.id);

    expect(query.statusCalls).toEqual(["PH-1"]);
    expect(result.changed).toBe(true);
    expect(result.queryState).toBe("SUCCESS");
    expect(result.payment.status).toBe("SUCCESS");
    expect(result.payment.mpesaReceipt).toBe("QGH7RECON1");
    expect(intent.status).toBe("completed");
    expect(repository.creditCalls).toHaveLength(1);
  });

  it("keeps a payment PENDING while PayHero reports it is still processing", async () => {
    const query = new FakePayHeroGateway({
      status: async () => ({ state: "PENDING" }),
    });
    const { service, repository } = setup({ payhero: query });
    const started = await service.initiateStkPush(VALID_REQUEST);
    repository.addIntent({
      invoiceId: "INV-001",
      providerReference: started.payment.providerReference,
      amount: 100,
    });

    const result = await service.reconcilePayment(started.payment.id);

    expect(result.changed).toBe(false);
    expect(result.queryState).toBe("PENDING");
    expect(result.payment.status).toBe("PENDING");
    expect(repository.creditCalls).toHaveLength(0);
  });

  it("marks a reconciled failure FAILED and fails the deposit intent", async () => {
    const query = new FakePayHeroGateway({
      status: async () => ({
        state: "FAILED",
        resultDesc: "Payment was not completed.",
      }),
    });
    const repository = new InMemoryPaymentRepository();
    const { service } = setup({ repository, payhero: query });
    const started = await service.initiateStkPush(VALID_REQUEST);
    const intent = repository.addIntent({
      invoiceId: "INV-001",
      providerReference: started.payment.providerReference,
      amount: 100,
    });

    const result = await service.reconcilePayment(started.payment.id);

    expect(result.changed).toBe(true);
    expect(result.queryState).toBe("FAILED");
    expect(result.payment.status).toBe("FAILED");
    expect(result.payment.resultDesc).toBe("Payment was not completed.");
    expect(intent.status).toBe("failed");
    expect(repository.creditCalls).toHaveLength(0);
  });

  it("rejects a status amount that does not match the payment", async () => {
    const query = new FakePayHeroGateway({
      status: async () => ({
        state: "SUCCESS",
        resultDesc: "Payment completed.",
        receipt: "QGH7RECON2",
        amount: 50,
        externalReference: null,
      }),
    });
    const repository = new InMemoryPaymentRepository();
    const { service } = setup({ repository, payhero: query });
    const started = await service.initiateStkPush(VALID_REQUEST);
    const intent = repository.addIntent({
      invoiceId: "INV-001",
      providerReference: started.payment.providerReference,
      amount: 100,
    });

    const result = await service.reconcilePayment(started.payment.id);

    expect(result.changed).toBe(true);
    expect(result.queryState).toBe("FAILED");
    expect(result.payment.status).toBe("FAILED");
    expect(result.payment.resultDesc).toContain("Amount mismatch");
    expect(intent.status).toBe("failed");
    expect(repository.creditCalls).toHaveLength(0);
  });

  it("rejects a status response with a different external reference", async () => {
    const query = new FakePayHeroGateway({
      status: async () => ({
        state: "SUCCESS",
        resultDesc: "Payment completed.",
        receipt: "QGH7RECON3",
        amount: 100,
        externalReference: "xel_someone_else",
      }),
    });
    const repository = new InMemoryPaymentRepository();
    const { service } = setup({ repository, payhero: query });
    const started = await service.initiateStkPush(VALID_REQUEST);
    repository.addIntent({
      invoiceId: "INV-001",
      providerReference: started.payment.providerReference,
      amount: 100,
    });

    await expect(
      service.reconcilePayment(started.payment.id),
    ).rejects.toMatchObject({ code: "PAYHERO_ERROR" });
    expect(
      (await repository.getPayment(started.payment.id))?.status,
    ).toBe("PENDING");
    expect(repository.creditCalls).toHaveLength(0);
  });

  it("returns a terminal payment without calling PayHero", async () => {
    const query = new FakePayHeroGateway();
    const { service, repository } = setup({ payhero: query });
    const started = await service.initiateStkPush(VALID_REQUEST);
    repository.addIntent({
      invoiceId: "INV-001",
      providerReference: started.payment.providerReference,
      amount: 100,
    });
    await service.handleCallback(
      makeSuccessCallback({
        externalReference: started.payment.externalReference ?? "",
        amount: 100,
      }),
    );

    const result = await service.reconcilePayment(started.payment.id);

    expect(result.changed).toBe(false);
    expect(result.queryState).toBe("TERMINAL");
    expect(query.statusCalls).toHaveLength(0);
  });

  it("fills a late receipt without crediting again", async () => {
    const query = new FakePayHeroGateway({
      status: async () => ({
        state: "SUCCESS",
        resultDesc: "Success",
        receipt: null,
        amount: 100,
        externalReference: null,
      }),
    });
    const repository = new InMemoryPaymentRepository();
    const { service } = setup({ repository, payhero: query });
    const started = await service.initiateStkPush(VALID_REQUEST);
    const intent = repository.addIntent({
      invoiceId: "INV-001",
      providerReference: started.payment.providerReference,
      amount: 100,
    });

    await service.reconcilePayment(started.payment.id);
    expect(repository.creditCalls).toHaveLength(1);

    const late = await service.handleCallback(
      makeSuccessCallback({
        externalReference: started.payment.externalReference ?? "",
        amount: 100,
        receipt: "QGH7LATE01",
      }),
    );

    expect(late.outcome).toBe("duplicate");
    expect(late.payment?.mpesaReceipt).toBe("QGH7LATE01");
    expect(intent.receipt).toBe("QGH7LATE01");
    expect(repository.creditCalls).toHaveLength(1);
  });

  it("reconciles by provider reference", async () => {
    const query = new FakePayHeroGateway({
      status: async () => ({
        state: "SUCCESS",
        resultDesc: "Success",
        receipt: "QGH7BYREF1",
        amount: 100,
        externalReference: null,
      }),
    });
    const repository = new InMemoryPaymentRepository();
    const { service } = setup({ repository, payhero: query });
    const started = await service.initiateStkPush(VALID_REQUEST);
    repository.addIntent({
      invoiceId: "INV-001",
      providerReference: started.payment.providerReference,
      amount: 100,
    });

    const result = await service.reconcileByProviderReference("PH-1");

    expect(result?.payment.status).toBe("SUCCESS");
    expect(result?.payment.mpesaReceipt).toBe("QGH7BYREF1");
    await expect(
      service.reconcileByProviderReference("UNKNOWN"),
    ).resolves.toBeNull();
  });

  it("sweeps only PENDING payments older than CALLBACK_TIMEOUT_SECONDS", async () => {
    let now = Date.parse("2026-12-27T12:00:00Z");
    const query = new FakePayHeroGateway({
      status: async (reference) =>
        reference === "PH-1"
          ? {
              state: "SUCCESS",
              resultDesc: "Success",
              receipt: "QGH7SWEEP1",
              amount: 100,
              externalReference: null,
            }
          : { state: "PENDING" },
    });
    const repository = new InMemoryPaymentRepository();
    const { service } = setup({
      repository,
      payhero: query,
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
      providerReference: old.payment.providerReference,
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
      providerReference: fresh.payment.providerReference,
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
    expect(query.statusCalls).toEqual(["PH-1"]);
    expect(
      (await repository.getPayment(old.payment.id))?.status,
    ).toBe("SUCCESS");
    expect(
      (await repository.getPayment(fresh.payment.id))?.status,
    ).toBe("PENDING");
    expect(repository.creditCalls).toHaveLength(1);
  });

  it("skips old PENDING payments that never received a PayHero reference", async () => {
    const repository = new InMemoryPaymentRepository();
    const { service } = setup({ repository });
    await repository.createPayment({
      userId: null,
      externalReference: "xel_no_reference",
      phone: "254712345678",
      amount: 100,
      accountRef: "INV-NO-REF",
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
    const query = new FakePayHeroGateway({
      status: async () => {
        throw new PayHeroApiError("PayHero unavailable", {
          providerStatus: 503,
          retryable: true,
        });
      },
    });
    const repository = new InMemoryPaymentRepository();
    const { service } = setup({
      repository,
      payhero: query,
      clock: () => now,
    });
    await service.initiateStkPush(VALID_REQUEST);
    now += 120_000;

    const summary = await service.reconcileStalePayments();

    expect(summary.errors).toBe(1);
    expect(summary.updated).toBe(0);
    expect(query.statusCalls).toHaveLength(1);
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
