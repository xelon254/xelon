import { describe, expect, it, vi } from "vitest";

import { DarajaClient } from "../../lib/payments/daraja-client";
import { buildDarajaPassword, formatDarajaTimestamp } from "../../lib/payments/validation";
import {
  TEST_CONSUMER_KEY,
  TEST_CONSUMER_SECRET,
  TEST_PASSKEY,
  TEST_SHORTCODE,
  createTestConfig,
} from "./helpers";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

type FetchCall = { url: string; init: RequestInit };

function mockFetch(
  handler: (call: FetchCall, index: number) => Response | Promise<Response>,
) {
  const calls: FetchCall[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = { url: String(input), init: init ?? {} };
    calls.push(call);
    return handler(call, calls.length - 1);
  }) as typeof fetch;
  return { fetchImpl, calls };
}

const OAUTH_OK = {
  access_token: "test-access-token",
  expires_in: "3599",
};

const STK_OK = {
  MerchantRequestID: "MERCHANT-1",
  CheckoutRequestID: "CHECKOUT-1",
  ResponseCode: "0",
  ResponseDescription: "Success. Request accepted for processing",
  CustomerMessage: "Success. Request accepted for processing",
};

function isOAuth(url: string): boolean {
  return url.includes("/oauth/v1/generate");
}
function isPush(url: string): boolean {
  return url.includes("/mpesa/stkpush/v1/processrequest");
}
function isQuery(url: string): boolean {
  return url.includes("/mpesa/stkpushquery/v1/query");
}

const NOW = Date.parse("2026-12-27T09:30:45Z");

function createClient(
  handler: (call: FetchCall, index: number) => Response | Promise<Response>,
  now: () => number = () => NOW,
) {
  const { fetchImpl, calls } = mockFetch(handler);
  const sleep = vi.fn(async (_ms: number) => undefined);
  const client = new DarajaClient(createTestConfig(), {
    fetchImpl,
    now,
    sleep,
  });
  return { client, calls, sleep };
}

describe("DarajaClient STK Push", () => {
  it("requests and caches an OAuth token, then sends the expected STK Push payload", async () => {
    const { client, calls } = createClient((call) => {
      if (isOAuth(call.url)) return jsonResponse(OAUTH_OK);
      if (isPush(call.url)) return jsonResponse(STK_OK);
      throw new Error(`unexpected ${call.url}`);
    });

    const first = await client.stkPush({
      phone: "254712345678",
      amount: 150,
      accountRef: "DEPOSIT-REFERENCE-TOO-LONG",
      description: "Xelon deposit with a long description",
    });
    const second = await client.stkPush({
      phone: "254712345678",
      amount: 150,
      accountRef: "INV-2",
      description: "Second",
    });

    expect(first.merchantRequestId).toBe("MERCHANT-1");
    expect(first.checkoutRequestId).toBe("CHECKOUT-1");
    expect(second.checkoutRequestId).toBe("CHECKOUT-1");

    const oauthCalls = calls.filter((call) => isOAuth(call.url));
    const pushCalls = calls.filter((call) => isPush(call.url));
    expect(oauthCalls).toHaveLength(1);
    expect(pushCalls).toHaveLength(2);
    expect(oauthCalls[0].url).toBe(
      "https://sandbox.safaricom.co.ke/oauth/v1/generate?grant_type=client_credentials",
    );
    const expectedBasic = Buffer.from(
      `${TEST_CONSUMER_KEY}:${TEST_CONSUMER_SECRET}`,
    ).toString("base64");
    expect(
      (oauthCalls[0].init.headers as Record<string, string>).Authorization,
    ).toBe(`Basic ${expectedBasic}`);

    const headers = pushCalls[0].init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer test-access-token");
    expect(headers["Content-Type"]).toBe("application/json");

    const body = JSON.parse(String(pushCalls[0].init.body)) as Record<
      string,
      unknown
    >;
    const timestamp = formatDarajaTimestamp(NOW);
    expect(body).toEqual({
      BusinessShortCode: TEST_SHORTCODE,
      Password: buildDarajaPassword(TEST_SHORTCODE, TEST_PASSKEY, timestamp),
      Timestamp: timestamp,
      TransactionType: "CustomerBuyGoodsOnline",
      Amount: 150,
      PartyA: "254712345678",
      PartyB: TEST_SHORTCODE,
      PhoneNumber: "254712345678",
      CallBackURL: "https://example.test/api/callbacks/mpesa",
      AccountReference: "DEPOSIT-REFE",
      TransactionDesc: "Xelon deposit",
    });
    expect(timestamp).toBe("20261227123045");
    expect(String(body.AccountReference).length).toBeLessThanOrEqual(12);
    expect(String(body.TransactionDesc).length).toBeLessThanOrEqual(13);
  });

  it("refreshes the token when it is close to expiry", async () => {
    let now = NOW;
    let tokenCount = 0;
    const { client, calls } = createClient((call) => {
      if (isOAuth(call.url)) {
        tokenCount += 1;
        return jsonResponse({
          access_token: `token-${tokenCount}`,
          expires_in: "120",
        });
      }
      return jsonResponse(STK_OK);
    }, () => now);

    await client.stkPush({
      phone: "254712345678",
      amount: 10,
      accountRef: "INV-1",
      description: "Test",
    });
    // TTL 120s minus a 12s refresh buffer = 108s; move past it.
    now += 109_000;
    await client.stkPush({
      phone: "254712345678",
      amount: 10,
      accountRef: "INV-2",
      description: "Test",
    });

    const oauthCalls = calls.filter((call) => isOAuth(call.url));
    const pushCalls = calls.filter((call) => isPush(call.url));
    expect(oauthCalls).toHaveLength(2);
    expect(
      (pushCalls[1].init.headers as Record<string, string>).Authorization,
    ).toBe("Bearer token-2");
  });

  it("retries transient OAuth failures with backoff", async () => {
    let oauthAttempt = 0;
    const { client, calls, sleep } = createClient((call) => {
      if (isOAuth(call.url)) {
        oauthAttempt += 1;
        if (oauthAttempt < 3) {
          return jsonResponse({ errorMessage: "Busy" }, 503);
        }
        return jsonResponse(OAUTH_OK);
      }
      return jsonResponse(STK_OK);
    });

    await client.stkPush({
      phone: "254712345678",
      amount: 10,
      accountRef: "INV-1",
      description: "Test",
    });

    expect(calls.filter((call) => isOAuth(call.url))).toHaveLength(3);
    expect(sleep.mock.calls.map((args) => args[0])).toEqual([250, 500]);
  });

  it("does not retry non-transient OAuth failures", async () => {
    const { client, calls, sleep } = createClient((call) => {
      if (isOAuth(call.url)) {
        return jsonResponse(
          { error: "invalid_client", error_description: "Bad credentials" },
          400,
        );
      }
      return jsonResponse(STK_OK);
    });

    await expect(
      client.stkPush({
        phone: "254712345678",
        amount: 10,
        accountRef: "INV-1",
        description: "Test",
      }),
    ).rejects.toMatchObject({ code: "DARAJA_ERROR" });
    expect(calls.filter((call) => isOAuth(call.url))).toHaveLength(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("never blindly retries STK Push on a 5xx response", async () => {
    const { client, calls, sleep } = createClient((call) => {
      if (isOAuth(call.url)) return jsonResponse(OAUTH_OK);
      if (isPush(call.url)) {
        return jsonResponse({ errorMessage: "Internal error" }, 500);
      }
      throw new Error(`unexpected ${call.url}`);
    });

    const error = await client
      .stkPush({
        phone: "254712345678",
        amount: 10,
        accountRef: "INV-1",
        description: "Test",
      })
      .catch((caught: unknown) => caught);

    expect(error).toMatchObject({
      code: "DARAJA_ERROR",
      httpStatus: 502,
      ambiguous: true,
      retryable: true,
      providerStatus: 500,
    });
    expect(calls.filter((call) => isPush(call.url))).toHaveLength(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("surfaces explicit Daraja STK Push rejection details", async () => {
    const { client } = createClient((call) => {
      if (isOAuth(call.url)) return jsonResponse(OAUTH_OK);
      return jsonResponse(
        {
          requestId: "req-1",
          errorCode: "400.002.02",
          errorMessage: "Bad Request - Invalid PhoneNumber",
        },
        400,
      );
    });

    await expect(
      client.stkPush({
        phone: "254712345678",
        amount: 10,
        accountRef: "INV-1",
        description: "Test",
      }),
    ).rejects.toMatchObject({
      code: "DARAJA_ERROR",
      errorCode: "400.002.02",
      providerStatus: 400,
      message: expect.stringContaining("Invalid PhoneNumber"),
    });
  });

  it("refreshes the token once and retries STK Push after a 401", async () => {
    let oauthAttempt = 0;
    let pushAttempt = 0;
    const { client, calls } = createClient((call) => {
      if (isOAuth(call.url)) {
        oauthAttempt += 1;
        return jsonResponse({
          access_token: `token-${oauthAttempt}`,
          expires_in: "3599",
        });
      }
      pushAttempt += 1;
      if (pushAttempt === 1) {
        return jsonResponse({ errorMessage: "Invalid token" }, 401);
      }
      return jsonResponse(STK_OK);
    });

    const result = await client.stkPush({
      phone: "254712345678",
      amount: 10,
      accountRef: "INV-1",
      description: "Test",
    });

    expect(result.checkoutRequestId).toBe("CHECKOUT-1");
    expect(calls.filter((call) => isOAuth(call.url))).toHaveLength(2);
    const pushCalls = calls.filter((call) => isPush(call.url));
    expect(pushCalls).toHaveLength(2);
    expect(
      (pushCalls[1].init.headers as Record<string, string>).Authorization,
    ).toBe("Bearer token-2");
  });
});

describe("DarajaClient STK Query", () => {
  it("treats the pending error code 500.001.1001 as PENDING", async () => {
    const { client } = createClient((call) => {
      if (isOAuth(call.url)) return jsonResponse(OAUTH_OK);
      if (isQuery(call.url)) {
        return jsonResponse(
          {
            requestId: "req-1",
            errorCode: "500.001.1001",
            errorMessage:
              "The transaction is being processed, please wait for the callback.",
          },
          500,
        );
      }
      throw new Error(`unexpected ${call.url}`);
    });

    await expect(client.stkQuery("CHECKOUT-1")).resolves.toEqual({
      state: "PENDING",
    });
  });

  it("parses a successful query result", async () => {
    const { client } = createClient((call) => {
      if (isOAuth(call.url)) return jsonResponse(OAUTH_OK);
      return jsonResponse({
        ResponseCode: "0",
        ResultCode: 0,
        ResultDesc: "The process has been successfully completed.",
        MpesaReceiptNumber: "QGH7TEST01",
      });
    });

    await expect(client.stkQuery("CHECKOUT-1")).resolves.toEqual({
      state: "SUCCESS",
      resultCode: 0,
      resultDesc: "The process has been successfully completed.",
      receipt: "QGH7TEST01",
    });
  });

  it("parses a cancelled query result", async () => {
    const { client } = createClient((call) => {
      if (isOAuth(call.url)) return jsonResponse(OAUTH_OK);
      return jsonResponse({
        ResponseCode: "0",
        ResultCode: 1032,
        ResultDesc: "Request cancelled by user",
      });
    });

    await expect(client.stkQuery("CHECKOUT-1")).resolves.toMatchObject({
      state: "CANCELLED",
      resultCode: 1032,
    });
  });

  it("retries transient query failures with backoff and succeeds", async () => {
    let queryAttempts = 0;
    const { client, calls, sleep } = createClient((call) => {
      if (isOAuth(call.url)) return jsonResponse(OAUTH_OK);
      queryAttempts += 1;
      if (queryAttempts === 1) {
        return jsonResponse({ errorMessage: "Upstream error" }, 502);
      }
      return jsonResponse({
        ResponseCode: "0",
        ResultCode: 0,
        ResultDesc: "Success",
      });
    });

    const result = await client.stkQuery("CHECKOUT-1");

    expect(result.state).toBe("SUCCESS");
    expect(calls.filter((call) => isQuery(call.url))).toHaveLength(2);
    expect(sleep.mock.calls.map((args) => args[0])).toEqual([250]);
  });

  it("gives up after three transient query failures", async () => {
    const { client, calls, sleep } = createClient((call) => {
      if (isOAuth(call.url)) return jsonResponse(OAUTH_OK);
      return jsonResponse({ errorMessage: "Upstream error" }, 503);
    });

    await expect(client.stkQuery("CHECKOUT-1")).rejects.toMatchObject({
      code: "DARAJA_ERROR",
      retryable: true,
    });
    expect(calls.filter((call) => isQuery(call.url))).toHaveLength(3);
    expect(sleep.mock.calls.map((args) => args[0])).toEqual([250, 500]);
  });
});
