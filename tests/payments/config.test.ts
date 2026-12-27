import { describe, expect, it } from "vitest";

import {
  buildPayHeroAuthorization,
  loadPaymentConfig,
  PAYHERO_BASE_URL,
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
  PAYHERO_API_USERNAME: "key",
  PAYHERO_API_PASSWORD: "secret",
  PAYHERO_CHANNEL_ID: "12345",
  PAYHERO_CALLBACK_URL: "https://xelonmarkets.tech/api/callbacks/payhero",
};

describe("loadPaymentConfig", () => {
  it("loads PayHero defaults", () => {
    const config = loadPaymentConfig(env(BASE_ENV));
    expect(config).toEqual({
      baseUrl: PAYHERO_BASE_URL,
      auth: { mode: "basic", username: "key", password: "secret" },
      channelId: 12345,
      callbackUrl: "https://xelonmarkets.tech/api/callbacks/payhero",
      callbackTimeoutSeconds: 60,
    });
  });

  it("prefers PAYHERO_API_TOKEN over username and password", () => {
    const config = loadPaymentConfig(
      env({
        PAYHERO_API_TOKEN: "dXNlcjpwYXNz",
        PAYHERO_CHANNEL_ID: "12345",
        PAYHERO_CALLBACK_URL: "https://xelonmarkets.tech/api/callbacks/payhero",
      }),
    );
    expect(config.auth).toEqual({ mode: "token", token: "dXNlcjpwYXNz" });
  });

  it("builds the Basic authorization header for both auth modes", () => {
    expect(
      buildPayHeroAuthorization({
        mode: "basic",
        username: "user",
        password: "pass",
      }),
    ).toBe(`Basic ${Buffer.from("user:pass").toString("base64")}`);
    expect(
      buildPayHeroAuthorization({ mode: "token", token: "abc123" }),
    ).toBe("Basic abc123");
    expect(
      buildPayHeroAuthorization({ mode: "token", token: "Basic abc123" }),
    ).toBe("Basic abc123");
  });

  it("requires username and password when no token is set", () => {
    expect(() =>
      loadPaymentConfig(env({ ...BASE_ENV, PAYHERO_API_USERNAME: "" })),
    ).toThrow(PaymentConfigurationError);
    expect(() =>
      loadPaymentConfig(env({ ...BASE_ENV, PAYHERO_API_PASSWORD: "" })),
    ).toThrow(PaymentConfigurationError);
  });

  it("requires a positive integer channel ID", () => {
    for (const value of ["", "abc", "0", "-1", "12.5", "99999999999"]) {
      expect(() =>
        loadPaymentConfig(env({ ...BASE_ENV, PAYHERO_CHANNEL_ID: value })),
      ).toThrow(PaymentConfigurationError);
    }
  });

  it("requires HTTPS for the callback URL and base URL override", () => {
    expect(() =>
      loadPaymentConfig(
        env({
          ...BASE_ENV,
          PAYHERO_CALLBACK_URL: "http://localhost:3000/api/callbacks/payhero",
        }),
      ),
    ).toThrow(PaymentConfigurationError);
    expect(() =>
      loadPaymentConfig(
        env({
          ...BASE_ENV,
          PAYHERO_BASE_URL: "http://backend.payhero.co.ke",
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
});

describe("serializePayment", () => {
  it("omits raw callback payloads and internal fields", () => {
    const serialized = serializePayment({
      id: "00000000-0000-4000-8000-000000000001",
      userId: "user-1",
      externalReference: "xel_secret",
      providerReference: "E8UWT7CLUW",
      phone: "254712345678",
      amount: 100,
      accountRef: "INV-1",
      description: "Xelon deposit",
      status: "SUCCESS",
      resultDesc: "Payment completed.",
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
      reference: "E8UWT7CLUW",
      mpesaReceiptNumber: "QGH7TEST01",
      resultDescription: "Payment completed.",
      createdAt: "2026-12-27T09:00:00.000Z",
      updatedAt: "2026-12-27T09:00:05.000Z",
    });
    expect("rawCallback" in serialized).toBe(false);
    expect("userId" in serialized).toBe(false);
    expect("externalReference" in serialized).toBe(false);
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
