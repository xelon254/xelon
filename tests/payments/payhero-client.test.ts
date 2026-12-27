import { describe, expect, it } from "vitest";

import type { PaymentConfig } from "../../lib/payments/config";
import { PayHeroApiError } from "../../lib/payments/errors";
import { PayHeroClient } from "../../lib/payments/payhero-client";

const BASE_CONFIG: PayHeroClientConfig = {
  baseUrl: "https://backend.payhero.co.ke",
  auth: { mode: "basic", username: "user", password: "pass" },
  channelId: 12345,
  callbackUrl: "https://xelonmarkets.tech/api/callbacks/payhero",
};

type PayHeroClientConfig = Pick<
  PaymentConfig,
  "baseUrl" | "auth" | "channelId" | "callbackUrl"
>;

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function createClient(
  responses: Response[],
  configOverrides: Partial<PayHeroClientConfig> = {},
) {
  const requests: Array<{ url: string; init?: RequestInit }> = [];
  const sleeps: number[] = [];
  const client = new PayHeroClient(
    { ...BASE_CONFIG, ...configOverrides },
    {
      fetchImpl: async (input, init) => {
        requests.push({ url: String(input), init });
        const next = responses.shift();
        if (!next) {
          throw new Error("No mocked response left");
        }
        return next;
      },
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    },
  );
  return { client, requests, sleeps };
}

describe("PayHeroClient STK Push", () => {
  it("sends Basic Auth and the documented JSON body with channel_id", async () => {
    const { client, requests } = createClient([
      jsonResponse(201, {
        success: true,
        status: "QUEUED",
        reference: "E8UWT7CLUW",
        CheckoutRequestID: "ws_CO_123",
      }),
    ]);

    const result = await client.stkPush({
      phone: "254712345678",
      amount: 100,
      externalReference: "xel_abc123",
    });

    expect(result).toEqual({
      reference: "E8UWT7CLUW",
      status: "QUEUED",
      checkoutRequestId: "ws_CO_123",
    });
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe("https://backend.payhero.co.ke/api/v2/payments");
    expect(requests[0].init?.method).toBe("POST");
    expect(requests[0].init?.headers).toMatchObject({
      Authorization: `Basic ${Buffer.from("user:pass").toString("base64")}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    });
    expect(JSON.parse(String(requests[0].init?.body))).toEqual({
      amount: 100,
      phone_number: "254712345678",
      channel_id: 12345,
      provider: "m-pesa",
      external_reference: "xel_abc123",
      callback_url: "https://xelonmarkets.tech/api/callbacks/payhero",
    });
  });

  it("uses a token auth value when configured", async () => {
    const { client, requests } = createClient(
      [
        jsonResponse(201, {
          success: true,
          status: "QUEUED",
          reference: "E8UWT7CLUW",
        }),
      ],
      { auth: { mode: "token", token: "dXNlcjpwYXNz" } },
    );

    await client.stkPush({
      phone: "254712345678",
      amount: 100,
      externalReference: "xel_abc123",
    });

    expect(requests[0].init?.headers).toMatchObject({
      Authorization: "Basic dXNlcjpwYXNz",
    });
  });

  it("does not retry POST on HTTP 500 and marks it ambiguous", async () => {
    const { client, requests } = createClient([
      new Response("upstream error", { status: 500 }),
    ]);

    await expect(
      client.stkPush({
        phone: "254712345678",
        amount: 100,
        externalReference: "xel_abc123",
      }),
    ).rejects.toMatchObject({
      code: "PAYHERO_ERROR",
      providerStatus: 500,
      ambiguous: true,
    });
    expect(requests).toHaveLength(1);
  });

  it("marks a network error as ambiguous without retrying", async () => {
    let calls = 0;
    const client = new PayHeroClient(BASE_CONFIG, {
      fetchImpl: async () => {
        calls += 1;
        throw new Error("socket hang up");
      },
    });

    await expect(
      client.stkPush({
        phone: "254712345678",
        amount: 100,
        externalReference: "xel_abc123",
      }),
    ).rejects.toMatchObject({
      code: "PAYHERO_ERROR",
      errorCode: "NETWORK_ERROR",
      ambiguous: true,
    });
    expect(calls).toBe(1);
  });

  it("marks HTTP 429 as ambiguous and HTTP 4xx as definite", async () => {
    const { client: rateLimited } = createClient([
      jsonResponse(429, { error_message: "Too many requests" }),
    ]);
    await expect(
      rateLimited.stkPush({
        phone: "254712345678",
        amount: 100,
        externalReference: "xel_abc",
      }),
    ).rejects.toMatchObject({ ambiguous: true, providerStatus: 429 });

    const { client: rejected } = createClient([
      jsonResponse(400, {
        error_code: "invalid_phone",
        error_message: "Invalid PhoneNumber",
      }),
    ]);
    await expect(
      rejected.stkPush({
        phone: "254712345678",
        amount: 100,
        externalReference: "xel_abc",
      }),
    ).rejects.toMatchObject({
      code: "PAYHERO_ERROR",
      ambiguous: false,
      providerStatus: 400,
      errorCode: "invalid_phone",
    });
  });

  it("treats success:false and missing references as errors", async () => {
    const { client: refused } = createClient([
      jsonResponse(200, { success: false, status: "FAILED", reference: "X" }),
    ]);
    await expect(
      refused.stkPush({
        phone: "254712345678",
        amount: 100,
        externalReference: "xel_abc",
      }),
    ).rejects.toMatchObject({ code: "PAYHERO_ERROR", ambiguous: false });

    const { client: missing } = createClient([
      jsonResponse(201, { success: true, status: "QUEUED" }),
    ]);
    await expect(
      missing.stkPush({
        phone: "254712345678",
        amount: 100,
        externalReference: "xel_abc",
      }),
    ).rejects.toMatchObject({
      code: "PAYHERO_ERROR",
      errorCode: "INVALID_RESPONSE",
      ambiguous: true,
    });
  });
});

describe("PayHeroClient transaction status", () => {
  it("maps QUEUED, PENDING, PROCESSING and 404 to PENDING", async () => {
    for (const [status, expected] of [
      [200, { body: { status: "QUEUED" } }],
      [200, { body: { status: "PENDING" } }],
      [200, { body: { status: "PROCESSING" } }],
      [404, { body: { error_code: "resource_not_found" } }],
    ] as const) {
      const { client } = createClient([jsonResponse(status, expected.body)]);
      await expect(client.transactionStatus("E8UWT7CLUW")).resolves.toEqual({
        state: "PENDING",
      });
    }
  });

  it("parses SUCCESS fields and receipt priority", async () => {
    const { client, requests } = createClient([
      jsonResponse(200, {
        status: "SUCCESS",
        amount: "100",
        external_reference: "xel_abc123",
        third_party_reference: "QGH7RECEIPT",
        payment_reference: "PAYREF",
        provider_reference: "PROVREF",
        description: "Payment received",
      }),
    ]);

    const result = await client.transactionStatus("E8UWT7CLUW");

    expect(requests[0].url).toBe(
      "https://backend.payhero.co.ke/api/v2/transaction-status?reference=E8UWT7CLUW",
    );
    expect(requests[0].init?.method).toBe("GET");
    expect(result).toEqual({
      state: "SUCCESS",
      resultDesc: "Payment received",
      receipt: "QGH7RECEIPT",
      amount: 100,
      externalReference: "xel_abc123",
    });
  });

  it.each(["FAILED", "CANCELLED", "CANCELED"])(
    "maps %s to FAILED",
    async (status) => {
      const { client } = createClient([jsonResponse(200, { status })]);
      await expect(client.transactionStatus("E8UWT7CLUW")).resolves.toEqual({
        state: "FAILED",
        resultDesc: "Payment was not completed.",
      });
    },
  );

  it("retries transient status failures and then succeeds", async () => {
    const { client, requests, sleeps } = createClient([
      jsonResponse(503, { error_message: "unavailable" }),
      jsonResponse(429, { error_message: "rate limited" }),
      jsonResponse(200, { status: "PENDING" }),
    ]);

    await expect(client.transactionStatus("E8UWT7CLUW")).resolves.toEqual({
      state: "PENDING",
    });
    expect(requests).toHaveLength(3);
    expect(sleeps).toEqual([250, 500]);
  });

  it("throws after three transient status failures", async () => {
    const { client, requests, sleeps } = createClient([
      jsonResponse(503, {}),
      jsonResponse(503, {}),
      jsonResponse(503, {}),
    ]);

    await expect(client.transactionStatus("E8UWT7CLUW")).rejects.toBeInstanceOf(
      PayHeroApiError,
    );
    expect(requests).toHaveLength(3);
    expect(sleeps).toEqual([250, 500]);
  });

  it("does not retry a non-transient status failure or unexpected status", async () => {
    const { client: unauthorized, requests: unauthorizedRequests } =
      createClient([jsonResponse(401, { error_message: "unauthorized" })]);
    await expect(unauthorized.transactionStatus("E8UWT7CLUW")).rejects.toBeInstanceOf(
      PayHeroApiError,
    );
    expect(unauthorizedRequests).toHaveLength(1);

    const { client: unexpected, requests: unexpectedRequests } = createClient([
      jsonResponse(200, { status: "SOMETHING_NEW" }),
    ]);
    await expect(unexpected.transactionStatus("E8UWT7CLUW")).rejects.toMatchObject({
      errorCode: "INVALID_RESPONSE",
    });
    expect(unexpectedRequests).toHaveLength(1);
  });
});
