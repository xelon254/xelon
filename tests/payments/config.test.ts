import { describe, expect, it } from "vitest";

import {
  isCallbackTokenValid,
  loadPaymentConfig,
} from "../../lib/payments/config";
import { PaymentConfigurationError } from "../../lib/payments/errors";
import { serializePayment } from "../../lib/payments/presentation";
import {
  consumeRateLimit,
  resetRateLimitsForTests,
} from "../../lib/payments/rate-limit";

function env(values: Record<string, string | undefined>): NodeJS.ProcessEnv {
  return values as unknown as NodeJS.ProcessEnv;
}

const BASE_ENV = {
  DARAJA_ENV: "sandbox",
  DARAJA_CONSUMER_KEY: "key",
  DARAJA_CONSUMER_SECRET: "secret",
  DARAJA_SHORTCODE: "174379",
  DARAJA_PASSKEY: "passkey",
  DARAJA_CALLBACK_URL: "https://xelonmarkets.tech/api/callbacks/mpesa",
};

describe("loadPaymentConfig", () => {
  it("loads sandbox defaults", () => {
    const config = loadPaymentConfig(env(BASE_ENV));
    expect(config).toEqual({
      environment: "sandbox",
      baseUrl: "https://sandbox.safaricom.co.ke",
      consumerKey: "key",
      consumerSecret: "secret",
      shortcode: "174379",
      passkey: "passkey",
      callbackUrl: "https://xelonmarkets.tech/api/callbacks/mpesa",
      transactionType: "CustomerPayBillOnline",
      callbackTimeoutSeconds: 60,
    });
  });

  it("uses the production base URL and Buy Goods default when DARAJA_ENV=production", () => {
    const config = loadPaymentConfig(
      env({ ...BASE_ENV, DARAJA_ENV: "production" }),
    );
    expect(config.environment).toBe("production");
    expect(config.baseUrl).toBe("https://api.safaricom.co.ke");
    expect(config.transactionType).toBe("CustomerBuyGoodsOnline");
  });

  it("rejects a missing or invalid DARAJA_ENV", () => {
    expect(() => loadPaymentConfig(env({ ...BASE_ENV, DARAJA_ENV: "" }))).toThrow(
      PaymentConfigurationError,
    );
    expect(() =>
      loadPaymentConfig(env({ ...BASE_ENV, DARAJA_ENV: "prod" })),
    ).toThrow(PaymentConfigurationError);
  });

  it("requires HTTPS for the callback URL and base URL override", () => {
    expect(() =>
      loadPaymentConfig(
        env({
          ...BASE_ENV,
          DARAJA_CALLBACK_URL: "http://localhost:3000/api/callbacks/mpesa",
        }),
      ),
    ).toThrow(PaymentConfigurationError);
    expect(() =>
      loadPaymentConfig(
        env({
          ...BASE_ENV,
          DARAJA_BASE_URL: "http://sandbox.safaricom.co.ke",
        }),
      ),
    ).toThrow(PaymentConfigurationError);
  });

  it("validates CALLBACK_TIMEOUT_SECONDS", () => {
    expect(
      loadPaymentConfig(env({ ...BASE_ENV, CALLBACK_TIMEOUT_SECONDS: "30" }))
        .callbackTimeoutSeconds,
    ).toBe(30);
    for (const value of ["0", "-1", "abc", "1.5", "90000"]) {
      expect(() =>
        loadPaymentConfig(env({ ...BASE_ENV, CALLBACK_TIMEOUT_SECONDS: value })),
      ).toThrow(PaymentConfigurationError);
    }
  });

  it("supports explicit transaction type overrides and rejects invalid values", () => {
    expect(
      loadPaymentConfig(
        env({ ...BASE_ENV, DARAJA_TRANSACTION_TYPE: "CustomerBuyGoodsOnline" }),
      ).transactionType,
    ).toBe("CustomerBuyGoodsOnline");
    expect(
      loadPaymentConfig(
        env({
          ...BASE_ENV,
          DARAJA_ENV: "production",
          DARAJA_TRANSACTION_TYPE: "CustomerPayBillOnline",
        }),
      ).transactionType,
    ).toBe("CustomerPayBillOnline");
    expect(() =>
      loadPaymentConfig(
        env({ ...BASE_ENV, DARAJA_TRANSACTION_TYPE: "SomethingElse" }),
      ),
    ).toThrow(PaymentConfigurationError);
  });

  it("appends DARAJA_CALLBACK_SECRET as a token query parameter", () => {
    const config = loadPaymentConfig(
      env({ ...BASE_ENV, DARAJA_CALLBACK_SECRET: "cb-secret" }),
    );
    const url = new URL(config.callbackUrl);
    expect(url.searchParams.get("token")).toBe("cb-secret");
    expect(
      isCallbackTokenValid(
        "https://xelonmarkets.tech/api/callbacks/mpesa?token=cb-secret",
        env({ DARAJA_CALLBACK_SECRET: "cb-secret" }),
      ),
    ).toBe(true);
    expect(
      isCallbackTokenValid(
        "https://xelonmarkets.tech/api/callbacks/mpesa?token=wrong",
        env({ DARAJA_CALLBACK_SECRET: "cb-secret" }),
      ),
    ).toBe(false);
    expect(
      isCallbackTokenValid(
        "https://xelonmarkets.tech/api/callbacks/mpesa",
        env({}),
      ),
    ).toBe(true);
  });
});

describe("serializePayment", () => {
  it("omits raw callback payloads and internal fields", () => {
    const serialized = serializePayment({
      id: "00000000-0000-4000-8000-000000000001",
      userId: "user-1",
      merchantRequestId: "MERCHANT-1",
      checkoutRequestId: "CHECKOUT-1",
      phone: "254712345678",
      amount: 100,
      accountRef: "INV-1",
      description: "Xelon deposit",
      status: "SUCCESS",
      resultCode: 0,
      resultDesc: "Success",
      mpesaReceipt: "QGH7TEST01",
      rawCallback: { secret: "should not leak" },
      createdAt: "2026-12-27T09:00:00.000Z",
      updatedAt: "2026-12-27T09:00:05.000Z",
    });

    expect(serialized).toEqual({
      id: "00000000-0000-4000-8000-000000000001",
      status: "SUCCESS",
      amount: 100,
      phone: "254712345678",
      accountRef: "INV-1",
      description: "Xelon deposit",
      merchantRequestId: "MERCHANT-1",
      checkoutRequestId: "CHECKOUT-1",
      mpesaReceiptNumber: "QGH7TEST01",
      resultCode: 0,
      resultDescription: "Success",
      createdAt: "2026-12-27T09:00:00.000Z",
      updatedAt: "2026-12-27T09:00:05.000Z",
    });
    expect("rawCallback" in serialized).toBe(false);
    expect("userId" in serialized).toBe(false);
  });
});

describe("consumeRateLimit", () => {
  it("allows up to the limit within the window and then reports retry-after", () => {
    resetRateLimitsForTests();
    const windowMs = 60_000;
    expect(
      consumeRateLimit("test-key", { limit: 2, windowMs, now: 1_000 }).allowed,
    ).toBe(true);
    expect(
      consumeRateLimit("test-key", { limit: 2, windowMs, now: 2_000 }).allowed,
    ).toBe(true);
    const blocked = consumeRateLimit("test-key", {
      limit: 2,
      windowMs,
      now: 3_000,
    });
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBe(58);

    const afterWindow = consumeRateLimit("test-key", {
      limit: 2,
      windowMs,
      now: 62_000,
    });
    expect(afterWindow.allowed).toBe(true);
    resetRateLimitsForTests();
  });
});
