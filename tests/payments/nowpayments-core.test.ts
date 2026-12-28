import { createHmac } from "node:crypto";

import { describe, expect, it } from "vitest";

import { NowPaymentsApiError, PaymentConfigurationError } from "../../lib/payments/errors";
import { NowPaymentsClient } from "../../lib/payments/nowpayments/client";
import {
  assertNowPaymentsStartupConfig,
  isNowPaymentsEnabled,
  loadNowPaymentsConfig,
  NOWPAYMENTS_PRODUCTION_BASE_URL,
  NOWPAYMENTS_SANDBOX_BASE_URL,
} from "../../lib/payments/nowpayments/config";
import {
  compareDecimals,
  decimalsEqual,
  normalizeDecimal,
} from "../../lib/payments/nowpayments/decimal";
import {
  canonicalizeNowPaymentsPayload,
  computeNowPaymentsSignature,
  verifyNowPaymentsSignature,
} from "../../lib/payments/nowpayments/signature";
import {
  makeIpnPayload,
  makeNowPaymentsConfig,
  TEST_API_KEY,
  TEST_IPN_SECRET,
} from "./nowpayments-helpers";

function env(
  values: Record<string, string | undefined>,
): NodeJS.ProcessEnv {
  return values as unknown as NodeJS.ProcessEnv;
}

const BASE_ENV = {
  NOWPAYMENTS_ENABLED: "true",
  NOWPAYMENTS_ENV: "sandbox",
  NOWPAYMENTS_API_KEY: "api-key-value",
  NOWPAYMENTS_IPN_SECRET: "ipn-secret-value",
  NOWPAYMENTS_IPN_URL: "https://xelonmarkets.tech/api/webhooks/nowpayments",
};

describe("NOWPayments config", () => {
  it("defaults to the sandbox base URL and stablecoin pair", () => {
    const config = loadNowPaymentsConfig(env(BASE_ENV));
    expect(config.environment).toBe("sandbox");
    expect(config.baseUrl).toBe(NOWPAYMENTS_SANDBOX_BASE_URL);
    expect(config.payCurrencies).toEqual(["usdttrc20", "usdc"]);
    expect(config.minUsd).toBe(5);
    expect(config.maxUsd).toBe(10000);
    expect(config.timeoutMs).toBe(15000);
  });

  it("switches to the production base URL when NOWPAYMENTS_ENV=production", () => {
    const config = loadNowPaymentsConfig(
      env({ ...BASE_ENV, NOWPAYMENTS_ENV: "production" }),
    );
    expect(config.environment).toBe("production");
    expect(config.baseUrl).toBe(NOWPAYMENTS_PRODUCTION_BASE_URL);
  });

  it("fails when required secrets are missing, blank, or use insecure URLs", () => {
    for (const key of [
      "NOWPAYMENTS_API_KEY",
      "NOWPAYMENTS_IPN_SECRET",
      "NOWPAYMENTS_IPN_URL",
      "NOWPAYMENTS_ENV",
    ]) {
      expect(() =>
        loadNowPaymentsConfig(env({ ...BASE_ENV, [key]: "" })),
      ).toThrow(PaymentConfigurationError);
    }
    expect(() =>
      loadNowPaymentsConfig(
        env({ ...BASE_ENV, NOWPAYMENTS_ENV: "staging" }),
      ),
    ).toThrow(PaymentConfigurationError);
    expect(() =>
      loadNowPaymentsConfig(
        env({
          ...BASE_ENV,
          NOWPAYMENTS_IPN_URL: "http://localhost:3000/api/webhooks/nowpayments",
        }),
      ),
    ).toThrow(PaymentConfigurationError);
    expect(() =>
      loadNowPaymentsConfig(
        env({ ...BASE_ENV, NOWPAYMENTS_API_BASE_URL: "http://insecure.test/v1" }),
      ),
    ).toThrow(PaymentConfigurationError);
  });

  it("validates currency list, bounds, and timeout", () => {
    expect(
      loadNowPaymentsConfig(
        env({
          ...BASE_ENV,
          NOWPAYMENTS_PAY_CURRENCIES: "USDTTRC20, btc, usdttrc20",
        }),
      ).payCurrencies,
    ).toEqual(["usdttrc20", "btc"]);
    expect(
      loadNowPaymentsConfig(
        env({ ...BASE_ENV, NOWPAYMENTS_PAY_CURRENCIES: "" }),
      ).payCurrencies,
    ).toEqual(["usdttrc20", "usdc"]);
    const tooMany = Array.from(
      { length: 13 },
      (_, index) => `c${String(index + 1).padStart(2, "0")}`,
    ).join(",");
    for (const value of [",,,", "a", "usdt trc20", "usdt;drop", tooMany]) {
      expect(() =>
        loadNowPaymentsConfig(
          env({ ...BASE_ENV, NOWPAYMENTS_PAY_CURRENCIES: value }),
        ),
      ).toThrow(PaymentConfigurationError);
    }
    expect(() =>
      loadNowPaymentsConfig(
        env({ ...BASE_ENV, NOWPAYMENTS_MIN_USD: "100", NOWPAYMENTS_MAX_USD: "50" }),
      ),
    ).toThrow(PaymentConfigurationError);
    expect(() =>
      loadNowPaymentsConfig(env({ ...BASE_ENV, NOWPAYMENTS_MIN_USD: "0" })),
    ).toThrow(PaymentConfigurationError);
    expect(() =>
      loadNowPaymentsConfig(env({ ...BASE_ENV, NOWPAYMENTS_TIMEOUT_MS: "999" })),
    ).toThrow(PaymentConfigurationError);
    expect(
      loadNowPaymentsConfig(env({ ...BASE_ENV, NOWPAYMENTS_TIMEOUT_MS: "20000" }))
        .timeoutMs,
    ).toBe(20000);
  });

  it("fails startup only when the feature is enabled", () => {
    expect(isNowPaymentsEnabled(env({}))).toBe(false);
    expect(() => assertNowPaymentsStartupConfig(env({}))).not.toThrow();
    expect(() =>
      assertNowPaymentsStartupConfig(env({ ...BASE_ENV })),
    ).not.toThrow();
    expect(() =>
      assertNowPaymentsStartupConfig(env({ NOWPAYMENTS_ENABLED: "true" })),
    ).toThrow(PaymentConfigurationError);
  });
});

describe("exact decimal helpers", () => {
  it("normalizes canonical decimal strings and rejects malformed values", () => {
    expect(normalizeDecimal("050.5000", 2)).toBe("50.5");
    expect(normalizeDecimal(50, 2)).toBe("50");
    expect(normalizeDecimal("0.000000000001", 12)).toBe("0.000000000001");
    for (const value of ["1.234", "-1", "1e3", "", "1.", ".5", Number.NaN, -1]) {
      expect(normalizeDecimal(value, 2)).toBeNull();
    }
  });

  it("compares decimals exactly without floating point", () => {
    expect(decimalsEqual("50.123456000000", "50.123456")).toBe(true);
    expect(decimalsEqual("50.123456", "50.123457")).toBe(false);
    expect(compareDecimals("0.1", "0.100000000001")).toBe(-1);
    expect(compareDecimals("2", "1.999999999999")).toBe(1);
    expect(compareDecimals("bad", "1")).toBeNull();
  });
});

describe("IPN signature verification", () => {
  it("sorts keys recursively and preserves arrays", () => {
    expect(
      canonicalizeNowPaymentsPayload({
        b: 1,
        a: { z: 2, y: [{ b: 1, a: 2 }] },
      }),
    ).toBe('{"a":{"y":[{"a":2,"b":1}],"z":2},"b":1}');
  });

  it("computes HMAC-SHA512 over the canonical payload and rejects tampering", () => {
    const payload = makeIpnPayload();
    const canonical = canonicalizeNowPaymentsPayload(payload);
    const expected = createHmac("sha512", TEST_IPN_SECRET)
      .update(canonical, "utf8")
      .digest("hex");
    expect(computeNowPaymentsSignature(payload, TEST_IPN_SECRET)).toBe(expected);

    const signature = computeNowPaymentsSignature(payload, TEST_IPN_SECRET);
    expect(
      verifyNowPaymentsSignature(payload, signature, TEST_IPN_SECRET),
    ).toBe(true);
    expect(
      verifyNowPaymentsSignature(payload, signature.toUpperCase(), TEST_IPN_SECRET),
    ).toBe(true);
    expect(
      verifyNowPaymentsSignature(payload, signature, "wrong-secret"),
    ).toBe(false);
    expect(
      verifyNowPaymentsSignature(
        { ...payload, actually_paid: 1 },
        signature,
        TEST_IPN_SECRET,
      ),
    ).toBe(false);
    expect(
      verifyNowPaymentsSignature(payload, "not-hex", TEST_IPN_SECRET),
    ).toBe(false);
    expect(verifyNowPaymentsSignature(payload, null, TEST_IPN_SECRET)).toBe(
      false,
    );
    expect(verifyNowPaymentsSignature(payload, signature, "")).toBe(false);
  });
});

describe("NowPaymentsClient", () => {
  it("posts the expected body and header without retries and returns validated fields", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return new Response(
        JSON.stringify({
          payment_id: "np_123",
          pay_address: "TAddress123",
          pay_amount: "50.125",
          pay_currency: "usdttrc20",
          payment_status: "waiting",
          valid_until: "2026-12-29T13:00:00.000Z",
          price_amount: 50,
          price_currency: "usd",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    const config = makeNowPaymentsConfig();
    const client = new NowPaymentsClient(config, fetchImpl);
    const result = await client.createPayment({
      priceAmount: "50",
      priceCurrency: "usd",
      payCurrency: "usdttrc20",
      orderId: "ord_123",
      orderDescription: "Xelon Market deposit",
      ipnCallbackUrl: config.ipnCallbackUrl,
    });

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${config.baseUrl}/payment`);
    expect(calls[0].init?.method).toBe("POST");
    expect(new Headers(calls[0].init?.headers).get("x-api-key")).toBe(
      TEST_API_KEY,
    );
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      price_amount: 50,
      price_currency: "usd",
      pay_currency: "usdttrc20",
      order_id: "ord_123",
      order_description: "Xelon Market deposit",
      ipn_callback_url: config.ipnCallbackUrl,
    });
    expect(result).toMatchObject({
      paymentId: "np_123",
      payAddress: "TAddress123",
      payAmount: "50.125",
      payCurrency: "usdttrc20",
      paymentStatus: "waiting",
      validUntil: "2026-12-29T13:00:00.000Z",
    });
  });

  it("throws generic provider errors without leaking raw response bodies or keys", async () => {
    const fetchImpl = (async () =>
      new Response(
        JSON.stringify({
          message: "internal provider secret detail",
          code: "AMOUNT_MINIMAL_ERROR",
          apiKey: TEST_API_KEY,
        }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      )) as typeof fetch;
    const client = new NowPaymentsClient(makeNowPaymentsConfig(), fetchImpl);

    let caught: unknown;
    try {
      await client.createPayment({
        priceAmount: "50",
        priceCurrency: "usd",
        payCurrency: "usdttrc20",
        orderId: "ord_123",
        orderDescription: "Xelon Market deposit",
        ipnCallbackUrl: "https://example.test/ipn",
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(NowPaymentsApiError);
    const apiError = caught as NowPaymentsApiError;
    expect(apiError.code).toBe("NOWPAYMENTS_ERROR");
    expect(apiError.httpStatus).toBe(502);
    expect(apiError.providerStatus).toBe(400);
    expect(apiError.errorCode).toBe("AMOUNT_MINIMAL_ERROR");
    expect(apiError.ambiguous).toBe(false);
    expect(apiError.message).toBe(
      "Could not create a crypto deposit. Please try again.",
    );
    expect(JSON.stringify(apiError)).not.toContain("internal provider secret");
    expect(apiError.message).not.toContain(TEST_API_KEY);
  });

  it("marks network failures as ambiguous and retryable without details", async () => {
    const fetchImpl = (async () => {
      throw new TypeError("connect ECONNREFUSED secret-host");
    }) as typeof fetch;
    const client = new NowPaymentsClient(makeNowPaymentsConfig(), fetchImpl);
    await expect(
      client.createPayment({
        priceAmount: "50",
        priceCurrency: "usd",
        payCurrency: "usdttrc20",
        orderId: "ord_123",
        orderDescription: "Xelon Market deposit",
        ipnCallbackUrl: "https://example.test/ipn",
      }),
    ).rejects.toMatchObject({
      code: "NOWPAYMENTS_ERROR",
      ambiguous: true,
      retryable: true,
      message: "Could not create a crypto deposit. Please try again.",
    });
  });
});
