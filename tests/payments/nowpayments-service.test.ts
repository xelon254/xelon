import { describe, expect, it } from "vitest";

import { NowPaymentsApiError } from "../../lib/payments/errors";
import { NowPaymentsService } from "../../lib/payments/nowpayments/service";
import type { NowPaymentsConfig } from "../../lib/payments/nowpayments/config";
import {
  TEST_API_KEY,
  TEST_IPN_SECRET,
  TEST_ORDER_ID,
  TEST_PAYMENT_ID,
  TEST_PAY_ADDRESS,
  TEST_NOW,
  TEST_USER_ID,
  createCapturingLogger,
  FakeNowPaymentsGateway,
  InMemoryNowPaymentsRepository,
  makeIpnPayload,
  makeIpnRequest,
  makeNowPaymentsConfig,
  seedCryptoOrder,
} from "./nowpayments-helpers";

function setup(
  overrides: {
    repository?: InMemoryNowPaymentsRepository;
    gateway?: FakeNowPaymentsGateway;
    config?: Partial<NowPaymentsConfig>;
  } = {},
) {
  const repository =
    overrides.repository ?? new InMemoryNowPaymentsRepository();
  const gateway = overrides.gateway ?? new FakeNowPaymentsGateway();
  const capture = createCapturingLogger();
  const service = new NowPaymentsService({
    config: makeNowPaymentsConfig(overrides.config),
    gateway,
    repository,
    clock: () => TEST_NOW,
    logger: capture.logger,
  });
  return { service, repository, gateway, capture };
}

const CREATE_CONTEXT = {
  requestId: "req-create",
  userId: TEST_USER_ID,
};

describe("NOWPayments createDeposit", () => {
  it("creates a pending order, calls the gateway, and attaches provider details", async () => {
    const { service, repository, gateway, capture } = setup();

    const result = await service.createDeposit(
      { amount: "50", payCurrency: "usdttrc20" },
      CREATE_CONTEXT,
    );

    expect(gateway.calls).toHaveLength(1);
    expect(gateway.calls[0]).toMatchObject({
      priceAmount: "50",
      priceCurrency: "usd",
      payCurrency: "usdttrc20",
      orderId: result.orderId,
      orderDescription: "Xelon Market deposit",
      ipnCallbackUrl: makeNowPaymentsConfig().ipnCallbackUrl,
    });
    expect(result).toMatchObject({
      paymentId: TEST_PAYMENT_ID,
      payAddress: TEST_PAY_ADDRESS,
      payAmount: "50.123456",
      payCurrency: "usdttrc20",
    });

    const order = repository.orders.get(result.orderId);
    expect(order).toBeDefined();
    expect(order).toMatchObject({
      status: "pending",
      providerStatus: "waiting",
      priceAmount: "50",
      expectedAmount: "50.123456",
      paymentId: TEST_PAYMENT_ID,
      payAddress: TEST_PAY_ADDRESS,
    });

    expect(capture.serialized()).not.toContain(TEST_PAY_ADDRESS);
    expect(capture.serialized()).not.toContain(TEST_API_KEY);
  });

  it("validates amount and asset before calling the gateway", async () => {
    const { service, repository, gateway } = setup();

    await expect(
      service.createDeposit(
        { amount: "4.99", payCurrency: "usdttrc20" },
        CREATE_CONTEXT,
      ),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR", httpStatus: 400 });
    await expect(
      service.createDeposit(
        { amount: "50.123", payCurrency: "usdttrc20" },
        CREATE_CONTEXT,
      ),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR", httpStatus: 400 });
    await expect(
      service.createDeposit(
        { amount: "10001", payCurrency: "usdttrc20" },
        CREATE_CONTEXT,
      ),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR", httpStatus: 400 });
    await expect(
      service.createDeposit(
        { amount: "50", payCurrency: "btc" },
        CREATE_CONTEXT,
      ),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR", httpStatus: 400 });
    expect(gateway.calls).toHaveLength(0);
    expect(repository.orders.size).toBe(0);
  });

  it("marks the order failed and returns a generic error when the gateway rejects", async () => {
    const gateway = new FakeNowPaymentsGateway(async () => {
      throw new NowPaymentsApiError(
        "Could not create a crypto deposit. Please try again.",
        { providerStatus: 400, errorCode: "AMOUNT_MINIMAL_ERROR" },
      );
    });
    const { service, repository, capture } = setup({ gateway });

    await expect(
      service.createDeposit(
        { amount: "50", payCurrency: "usdttrc20" },
        CREATE_CONTEXT,
      ),
    ).rejects.toMatchObject({
      code: "NOWPAYMENTS_ERROR",
      httpStatus: 502,
      message: "Could not create a crypto deposit. Please try again.",
    });

    const order = [...repository.orders.values()][0];
    expect(order.status).toBe("failed");
    expect(order.failureReason).toBe("provider_rejected");
    expect(capture.serialized()).toContain("nowpayments.create_failed");
  });
});

describe("NOWPayments IPN signature", () => {
  it("rejects a wrong or missing signature with 401 before touching the database", async () => {
    const { service, repository } = setup();
    await seedCryptoOrder(repository);
    const payload = makeIpnPayload();
    const rawBody = JSON.stringify(payload);

    await expect(
      service.handleIpn(
        { rawBody, signature: "0".repeat(128) },
        { requestId: "req-sig" },
      ),
    ).rejects.toMatchObject({
      code: "INVALID_SIGNATURE",
      httpStatus: 401,
      message: "Invalid webhook signature.",
    });
    await expect(
      service.handleIpn({ rawBody, signature: null }, { requestId: "req-sig2" }),
    ).rejects.toMatchObject({ code: "INVALID_SIGNATURE", httpStatus: 401 });
    await expect(
      service.handleIpn({ rawBody, signature: "short" }, { requestId: "req-sig3" }),
    ).rejects.toMatchObject({ code: "INVALID_SIGNATURE", httpStatus: 401 });

    expect(repository.events.size).toBe(0);
    expect(repository.creditCalls).toHaveLength(0);
    expect(repository.orders.get(TEST_ORDER_ID)?.status).toBe("pending");
  });

  it("rejects a payload tampered after signing", async () => {
    const { service, repository } = setup();
    await seedCryptoOrder(repository);
    const original = makeIpnPayload({ payment_status: "waiting" });
    const signature = makeIpnRequest(original).signature;
    const tampered = makeIpnPayload({
      payment_status: "finished",
      actually_paid: 50.123456,
    });

    await expect(
      service.handleIpn(
        { rawBody: JSON.stringify(tampered), signature },
        { requestId: "req-tamper" },
      ),
    ).rejects.toMatchObject({ code: "INVALID_SIGNATURE", httpStatus: 401 });
    expect(repository.events.size).toBe(0);
    expect(repository.creditCalls).toHaveLength(0);
    expect(repository.orders.get(TEST_ORDER_ID)?.status).toBe("pending");
  });
});

describe("NOWPayments IPN replay protection", () => {
  it("rejects an IPN whose status timestamp is older than 5 minutes", async () => {
    const { service, repository } = setup();
    await seedCryptoOrder(repository);
    const stale = makeIpnPayload({
      updated_at: "2026-12-29T11:54:59.000Z",
    });

    await expect(
      service.handleIpn(makeIpnRequest(stale), { requestId: "req-stale" }),
    ).rejects.toMatchObject({
      code: "STALE_EVENT",
      httpStatus: 400,
      message: "Webhook event is stale.",
    });
    expect(repository.events.size).toBe(0);
    expect(repository.creditCalls).toHaveLength(0);
    expect(repository.orders.get(TEST_ORDER_ID)?.status).toBe("pending");
  });

  it("rejects future-dated IPNs more than 5 minutes ahead and missing timestamps", async () => {
    const { service, repository } = setup();
    await seedCryptoOrder(repository);

    const future = makeIpnPayload({
      updated_at: "2026-12-29T12:05:01.000Z",
    });
    await expect(
      service.handleIpn(makeIpnRequest(future), { requestId: "req-future" }),
    ).rejects.toMatchObject({ code: "STALE_EVENT", httpStatus: 400 });

    const missing = makeIpnPayload();
    delete missing.updated_at;
    delete missing.created_at;
    await expect(
      service.handleIpn(makeIpnRequest(missing), { requestId: "req-missing" }),
    ).rejects.toMatchObject({ code: "STALE_EVENT", httpStatus: 400 });
    expect(repository.creditCalls).toHaveLength(0);
  });

  it("accepts an IPN exactly at the 5-minute boundary", async () => {
    const { service, repository } = setup();
    await seedCryptoOrder(repository);
    const boundary = makeIpnPayload({
      updated_at: "2026-12-29T11:55:00.000Z",
    });

    const result = await service.handleIpn(makeIpnRequest(boundary), {
      requestId: "req-boundary",
    });
    expect(result.outcome).toBe("paid");
    expect(repository.creditCalls).toHaveLength(1);
  });

  it("treats duplicate IPNs idempotently and never double-credits", async () => {
    const { service, repository } = setup();
    await seedCryptoOrder(repository);
    const payload = makeIpnPayload();
    const request = makeIpnRequest(payload);

    const first = await service.handleIpn(request, { requestId: "req-1" });
    expect(first).toMatchObject({
      outcome: "paid",
      duplicate: false,
      status: "paid",
      transition: "pending->paid",
    });
    expect(repository.creditCalls).toEqual([
      { userId: TEST_USER_ID, amount: 50 },
    ]);

    const order = repository.orders.get(TEST_ORDER_ID);
    expect(order).toMatchObject({
      status: "paid",
      creditedAmount: "50",
    });
    expect(order?.paidAt).not.toBeNull();

    const duplicate = await service.handleIpn(request, {
      requestId: "req-2",
    });
    expect(duplicate).toMatchObject({
      outcome: "duplicate",
      duplicate: true,
      status: null,
      transition: null,
    });
    expect(repository.creditCalls).toHaveLength(1);

    // A fresh finished IPN with a different raw body is still a no-op once paid.
    const freshRaw = JSON.stringify(payload, null, 2);
    const freshSignature = makeIpnRequest(payload, { rawBody: freshRaw })
      .signature;
    const replay = await service.handleIpn(
      { rawBody: freshRaw, signature: freshSignature },
      { requestId: "req-3" },
    );
    expect(replay).toMatchObject({
      outcome: "already_paid",
      duplicate: false,
      status: "paid",
    });
    expect(repository.creditCalls).toHaveLength(1);
    expect(repository.orders.get(TEST_ORDER_ID)?.creditedAmount).toBe("50");
  });

  it("does not leak addresses, signatures, or API keys in logs", async () => {
    const { service, repository, capture } = setup();
    await seedCryptoOrder(repository);
    const payload = makeIpnPayload();
    const request = makeIpnRequest(payload);
    const signature = request.signature ?? "";

    await service.handleIpn(request, { requestId: "req-logs" });
    const serialized = capture.serialized();
    expect(serialized).not.toContain(TEST_PAY_ADDRESS);
    expect(serialized).not.toContain(`"${signature}"`);
    expect(serialized).not.toContain(TEST_IPN_SECRET);
    expect(serialized).not.toContain(TEST_API_KEY);
  });
});

describe("NOWPayments IPN amount reconciliation and confirmation gating", () => {
  it.each(["waiting", "confirming", "confirmed", "sending"])(
    "keeps the order pending on %s without crediting",
    async (providerStatus) => {
      const { service, repository } = setup();
      await seedCryptoOrder(repository);
      const payload = makeIpnPayload({
        payment_status: providerStatus,
        actually_paid: 50.123456,
      });

      const result = await service.handleIpn(makeIpnRequest(payload), {
        requestId: `req-${providerStatus}`,
      });

      expect(result.outcome).toBe("pending");
      expect(result.status).toBe("pending");
      const order = repository.orders.get(TEST_ORDER_ID);
      expect(order?.status).toBe("pending");
      expect(order?.providerStatus).toBe(providerStatus);
      expect(repository.creditCalls).toHaveLength(0);
    },
  );

  it("flags partially_paid for review and never credits", async () => {
    const { service, repository } = setup();
    await seedCryptoOrder(repository);
    const payload = makeIpnPayload({
      payment_status: "partially_paid",
      actually_paid: 20,
    });

    const result = await service.handleIpn(makeIpnRequest(payload), {
      requestId: "req-partial",
    });

    expect(result).toMatchObject({
      outcome: "partially_paid",
      status: "partially_paid",
    });
    const order = repository.orders.get(TEST_ORDER_ID);
    expect(order?.status).toBe("partially_paid");
    expect(order?.reviewReason).toBe("underpayment");
    expect(order?.actuallyPaid).toBe("20");
    expect(repository.creditCalls).toHaveLength(0);
  });

  it("flags an underpaid finished IPN for review and never credits", async () => {
    const { service, repository } = setup();
    await seedCryptoOrder(repository);
    const payload = makeIpnPayload({
      payment_status: "finished",
      actually_paid: "50.123455",
    });

    const result = await service.handleIpn(makeIpnRequest(payload), {
      requestId: "req-underpay",
    });

    expect(result).toMatchObject({ outcome: "review", status: "review" });
    const order = repository.orders.get(TEST_ORDER_ID);
    expect(order?.status).toBe("review");
    expect(order?.reviewReason).toBe("underpayment");
    expect(order?.actuallyPaid).toBe("50.123455");
    expect(repository.creditCalls).toHaveLength(0);
  });

  it("flags an overpaid finished IPN for review and never credits", async () => {
    const { service, repository } = setup();
    await seedCryptoOrder(repository);
    const payload = makeIpnPayload({
      payment_status: "finished",
      actually_paid: "50.123457",
    });

    const result = await service.handleIpn(makeIpnRequest(payload), {
      requestId: "req-overpay",
    });

    expect(result).toMatchObject({ outcome: "review", status: "review" });
    const order = repository.orders.get(TEST_ORDER_ID);
    expect(order?.status).toBe("review");
    expect(order?.reviewReason).toBe("amount_mismatch");
    expect(repository.creditCalls).toHaveLength(0);
  });

  it("flags a finished IPN with missing actually_paid for review", async () => {
    const { service, repository } = setup();
    await seedCryptoOrder(repository);
    const payload = makeIpnPayload({ payment_status: "finished" });
    delete payload.actually_paid;

    const result = await service.handleIpn(makeIpnRequest(payload), {
      requestId: "req-missing-paid",
    });

    expect(result).toMatchObject({ outcome: "review", status: "review" });
    expect(repository.orders.get(TEST_ORDER_ID)?.status).toBe("review");
    expect(repository.orders.get(TEST_ORDER_ID)?.reviewReason).toBe(
      "amount_mismatch",
    );
    expect(repository.creditCalls).toHaveLength(0);
  });

  it("accepts exact decimal equality with trailing zeros", async () => {
    const { service, repository } = setup();
    await seedCryptoOrder(repository, { payAmount: "50.123456" });
    const payload = makeIpnPayload({
      pay_amount: "50.123456000000",
      actually_paid: "50.123456000000",
    });

    const result = await service.handleIpn(makeIpnRequest(payload), {
      requestId: "req-trailing",
    });

    expect(result.outcome).toBe("paid");
    expect(repository.creditCalls).toHaveLength(1);
  });
});

describe("NOWPayments IPN order binding", () => {
  it("rejects an orphaned IPN for an unknown order", async () => {
    const { service, repository } = setup();
    const payload = makeIpnPayload({ order_id: "ord_missing_000" });

    await expect(
      service.handleIpn(makeIpnRequest(payload), { requestId: "req-orphan" }),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
      httpStatus: 404,
      message: "Order not found.",
    });
    expect(repository.creditCalls).toHaveLength(0);
    expect(repository.events.size).toBe(1);
    expect([...repository.events.values()][0].outcome).toBe("ignored");
  });

  it("rejects mismatched price amount, currencies, or expected pay_amount and marks review", async () => {
    const { service, repository } = setup();
    await seedCryptoOrder(repository);
    const payload = makeIpnPayload({
      price_amount: 99,
      price_currency: "eur",
      pay_currency: "usdc",
      pay_amount: 60,
    });

    await expect(
      service.handleIpn(makeIpnRequest(payload), { requestId: "req-mismatch" }),
    ).rejects.toMatchObject({
      code: "ORDER_MISMATCH",
      httpStatus: 400,
      message: "Webhook does not match order.",
    });
    const order = repository.orders.get(TEST_ORDER_ID);
    expect(order?.status).toBe("review");
    expect(order?.reviewReason).toBe("request_mismatch");
    expect(repository.creditCalls).toHaveLength(0);
  });

  it("rejects an IPN whose payment_id does not match the stored order", async () => {
    const { service, repository } = setup();
    await seedCryptoOrder(repository);
    const payload = makeIpnPayload({ payment_id: "np_other_payment" });

    await expect(
      service.handleIpn(makeIpnRequest(payload), {
        requestId: "req-pay-mismatch",
      }),
    ).rejects.toMatchObject({ code: "ORDER_MISMATCH", httpStatus: 400 });
    expect(repository.orders.get(TEST_ORDER_ID)?.status).toBe("pending");
    expect(repository.creditCalls).toHaveLength(0);
  });

  it("rejects invalid JSON and invalid payload shapes with validation errors", async () => {
    const { service, repository } = setup();
    await seedCryptoOrder(repository);

    await expect(
      service.handleIpn(
        { rawBody: "{not-json", signature: "0".repeat(128) },
        { requestId: "req-bad-json" },
      ),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR", httpStatus: 400 });

    const payload = makeIpnPayload();
    delete payload.payment_status;
    await expect(
      service.handleIpn(makeIpnRequest(payload), { requestId: "req-bad-shape" }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR", httpStatus: 400 });
    expect(repository.creditCalls).toHaveLength(0);
  });
});

describe("NOWPayments IPN final and unknown statuses", () => {
  it.each(["failed", "expired", "refunded", "cancelled"])(
    "marks a pending order %s without crediting",
    async (providerStatus) => {
      const { service, repository } = setup();
      await seedCryptoOrder(repository);

      const result = await service.handleIpn(
        makeIpnRequest(makeIpnPayload({ payment_status: providerStatus })),
        { requestId: `req-${providerStatus}` },
      );

      expect(result).toMatchObject({
        outcome: providerStatus,
        status: providerStatus,
      });
      const order = repository.orders.get(TEST_ORDER_ID);
      expect(order?.status).toBe(providerStatus);
      expect(order?.failureReason).toBe(providerStatus);
      expect(repository.creditCalls).toHaveLength(0);
    },
  );

  it("flags wrong-asset and unknown provider statuses for review without crediting", async () => {
    for (const providerStatus of ["wrong_asset", "wrong asset confirmed", "new_status"]) {
      const { service, repository } = setup();
      await seedCryptoOrder(repository);

      const result = await service.handleIpn(
        makeIpnRequest(makeIpnPayload({ payment_status: providerStatus })),
        { requestId: `req-${providerStatus}` },
      );

      expect(result).toMatchObject({ outcome: "review", status: "review" });
      expect(repository.orders.get(TEST_ORDER_ID)?.status).toBe("review");
      expect(repository.creditCalls).toHaveLength(0);
    }
  });
});

describe("NOWPayments order status lookup", () => {
  it("returns authoritative DB state for the owning user only", async () => {
    const { service, repository } = setup();
    await seedCryptoOrder(repository);

    const view = await service.getOrderStatus(TEST_USER_ID, TEST_PAYMENT_ID);
    expect(view).toMatchObject({
      orderId: TEST_ORDER_ID,
      paymentId: TEST_PAYMENT_ID,
      status: "pending",
      expectedAmount: "50.123456",
      payCurrency: "usdttrc20",
    });
    expect(
      (
        await service.getOrderStatus(TEST_USER_ID, TEST_ORDER_ID)
      ).orderId,
    ).toBe(TEST_ORDER_ID);

    await expect(
      service.getOrderStatus("another-user", TEST_ORDER_ID),
    ).rejects.toMatchObject({ code: "NOT_FOUND", httpStatus: 404 });
    await expect(
      service.getOrderStatus(TEST_USER_ID, "bad identifier!"),
    ).rejects.toMatchObject({ code: "NOT_FOUND", httpStatus: 404 });
  });
});
