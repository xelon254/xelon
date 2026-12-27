import { buildPayHeroAuthorization } from "./config";
import type { PaymentConfig } from "./config";
import { PayHeroApiError, PaymentError } from "./errors";
import type {
  PayHeroGateway,
  PayHeroQueryResult,
  PayHeroStkPushResponse,
  StkPushRequest,
} from "./types";

type FetchLike = typeof fetch;

type HttpResult = {
  status: number;
  ok: boolean;
  json: unknown;
  text: string;
};

type PayHeroClientConfig = Pick<
  PaymentConfig,
  "baseUrl" | "auth" | "channelId" | "callbackUrl"
>;

type PayHeroClientOptions = {
  fetchImpl?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
};

const REQUEST_TIMEOUT_MS = 15_000;
const QUERY_MAX_ATTEMPTS = 3;
const BACKOFF_MS = [250, 500, 1_000];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function readScalarString(value: unknown): string | null {
  if (typeof value === "string") return readString(value);
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return null;
}

function readNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function isAbortError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === "AbortError" || error.name === "TimeoutError")
  );
}

function extractProviderError(
  json: unknown,
  text: string,
): { code: string | null; message: string | null } {
  if (isRecord(json)) {
    const code =
      readScalarString(json.error_code) ??
      readScalarString(json.errorCode) ??
      readScalarString(json.code);
    const message =
      readString(json.error_message) ??
      readString(json.errorMessage) ??
      readString(json.message) ??
      readString(json.error) ??
      readString(json.detail);
    return { code, message };
  }
  const trimmed = text.trim();
  return {
    code: null,
    message: trimmed.length > 0 ? trimmed.slice(0, 300) : null,
  };
}

function getBackoffDelay(attempt: number): number {
  return BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)];
}

export class PayHeroClient implements PayHeroGateway {
  private readonly config: PayHeroClientConfig;
  private readonly fetchImpl: FetchLike;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(
    config: PayHeroClientConfig,
    options: PayHeroClientOptions = {},
  ) {
    this.config = config;
    this.fetchImpl =
      options.fetchImpl ??
      ((input, init) => fetch(input, init));
    this.sleep =
      options.sleep ??
      ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  private authorization(): string {
    return buildPayHeroAuthorization(this.config.auth);
  }

  private async request(
    url: string,
    init: RequestInit,
  ): Promise<HttpResult> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await this.fetchImpl(url, {
        ...init,
        signal: controller.signal,
      });
      const text = await response.text();
      let json: unknown = null;
      if (text.length > 0) {
        try {
          json = JSON.parse(text);
        } catch {
          json = null;
        }
      }
      return {
        status: response.status,
        ok: response.ok,
        json,
        text,
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  async stkPush(input: StkPushRequest): Promise<PayHeroStkPushResponse> {
    const url = `${this.config.baseUrl}/api/v2/payments`;
    const body = {
      amount: input.amount,
      phone_number: input.phone,
      channel_id: this.config.channelId,
      provider: "m-pesa",
      external_reference: input.externalReference,
      callback_url: this.config.callbackUrl,
    };

    let result: HttpResult;
    try {
      result = await this.request(url, {
        method: "POST",
        headers: {
          Authorization: this.authorization(),
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(body),
      });
    } catch (error) {
      const timedOut = isAbortError(error);
      throw new PayHeroApiError(
        timedOut
          ? "PayHero STK Push request timed out; no automatic retry was attempted."
          : "Could not reach PayHero STK Push; no automatic retry was attempted.",
        {
          httpStatus: 504,
          errorCode: timedOut ? "TIMEOUT" : "NETWORK_ERROR",
          retryable: true,
          ambiguous: true,
        },
      );
    }

    return this.parseStkPushResponse(result);
  }

  private parseStkPushResponse(result: HttpResult): PayHeroStkPushResponse {
    const json = isRecord(result.json) ? result.json : null;
    const provider = extractProviderError(result.json, result.text);

    if (result.ok) {
      if (json?.success === false) {
        throw new PayHeroApiError(
          `PayHero rejected the STK Push request (HTTP ${result.status}): ${
            provider.message ?? "request was not accepted."
          }`,
          {
            providerStatus: result.status,
            httpStatus: 502,
            errorCode: provider.code ?? undefined,
            errorMessage: provider.message ?? undefined,
          },
        );
      }

      const reference = json ? readScalarString(json.reference) : null;
      const status = (json ? readString(json.status) : null) ?? "QUEUED";
      if (!reference) {
        throw new PayHeroApiError(
          "PayHero STK Push response was missing the payment reference.",
          {
            providerStatus: result.status,
            errorCode: "INVALID_RESPONSE",
            retryable: true,
            ambiguous: true,
          },
        );
      }
      const checkoutRequestId =
        (json ? readScalarString(json.CheckoutRequestID) : null) ??
        (json ? readScalarString(json.checkout_request_id) : null);
      if (status.toUpperCase() === "FAILED") {
        throw new PayHeroApiError(
          `PayHero rejected the STK Push request (HTTP ${result.status}): payment status FAILED.`,
          {
            providerStatus: result.status,
            httpStatus: 502,
            errorCode: provider.code ?? "FAILED",
            errorMessage: provider.message ?? "Payment status FAILED.",
          },
        );
      }
      return {
        reference,
        status,
        ...(checkoutRequestId ? { checkoutRequestId } : {}),
      };
    }

    const ambiguous = result.status === 429 || result.status >= 500;
    const detail = provider.message ?? "Unexpected response from PayHero.";
    throw new PayHeroApiError(
      `PayHero rejected the STK Push request (HTTP ${result.status}): ${detail}`,
      {
        providerStatus: result.status,
        httpStatus: 502,
        errorCode: provider.code ?? undefined,
        errorMessage: provider.message ?? undefined,
        retryable: ambiguous,
        ambiguous,
      },
    );
  }

  async transactionStatus(reference: string): Promise<PayHeroQueryResult> {
    let lastError: PaymentError | null = null;

    for (let attempt = 0; attempt < QUERY_MAX_ATTEMPTS; attempt += 1) {
      try {
        return await this.statusOnce(reference);
      } catch (error) {
        const failure =
          error instanceof PaymentError
            ? error
            : new PayHeroApiError(
                isAbortError(error)
                  ? "PayHero transaction status request timed out."
                  : "Could not reach PayHero transaction status.",
                {
                  httpStatus: 504,
                  errorCode: isAbortError(error) ? "TIMEOUT" : "NETWORK_ERROR",
                  retryable: true,
                },
              );
        if (!failure.retryable) {
          throw failure;
        }
        lastError = failure;
        if (attempt < QUERY_MAX_ATTEMPTS - 1) {
          await this.sleep(getBackoffDelay(attempt));
        }
      }
    }

    throw (
      lastError ??
      new PayHeroApiError("PayHero transaction status lookup failed.", {
        httpStatus: 502,
      })
    );
  }

  private async statusOnce(reference: string): Promise<PayHeroQueryResult> {
    const url = `${this.config.baseUrl}/api/v2/transaction-status?reference=${encodeURIComponent(reference)}`;
    let result: HttpResult;
    try {
      result = await this.request(url, {
        method: "GET",
        headers: {
          Authorization: this.authorization(),
          Accept: "application/json",
        },
      });
    } catch (error) {
      const timedOut = isAbortError(error);
      throw new PayHeroApiError(
        timedOut
          ? "PayHero transaction status request timed out."
          : "Could not reach PayHero transaction status.",
        {
          httpStatus: 504,
          errorCode: timedOut ? "TIMEOUT" : "NETWORK_ERROR",
          retryable: true,
        },
      );
    }

    return this.parseStatusResponse(result);
  }

  private parseStatusResponse(result: HttpResult): PayHeroQueryResult {
    const json = isRecord(result.json) ? result.json : null;
    const provider = extractProviderError(result.json, result.text);

    if (result.status === 404) {
      return { state: "PENDING" };
    }

    if (result.status === 429 || result.status >= 500) {
      throw new PayHeroApiError(
        `PayHero transaction status failed (HTTP ${result.status})${
          provider.message ? `: ${provider.message}` : ""
        }.`,
        {
          providerStatus: result.status,
          errorCode: provider.code ?? undefined,
          errorMessage: provider.message ?? undefined,
          retryable: true,
        },
      );
    }

    if (!result.ok) {
      throw new PayHeroApiError(
        `PayHero transaction status failed (HTTP ${result.status})${
          provider.message ? `: ${provider.message}` : ""
        }.`,
        {
          providerStatus: result.status,
          errorCode: provider.code ?? undefined,
          errorMessage: provider.message ?? undefined,
        },
      );
    }

    const statusRaw = json ? readString(json.status) : null;
    if (!statusRaw) {
      throw new PayHeroApiError(
        "PayHero transaction status returned an unexpected response.",
        {
          providerStatus: result.status,
          errorCode: "INVALID_RESPONSE",
          errorMessage: provider.message ?? undefined,
        },
      );
    }

    const normalized = statusRaw.toUpperCase();
    if (
      normalized === "QUEUED" ||
      normalized === "PENDING" ||
      normalized === "PROCESSING"
    ) {
      return { state: "PENDING" };
    }

    if (normalized === "SUCCESS") {
      const receipt =
        (json ? readString(json.third_party_reference) : null) ??
        (json ? readString(json.payment_reference) : null) ??
        (json ? readString(json.provider_reference) : null) ??
        (json ? readString(json.MPESA_Reference) : null);
      const amount = json ? readNumber(json.amount) : null;
      const externalReference = json
        ? readScalarString(json.external_reference)
        : null;
      const resultDesc =
        (json ? readString(json.message) : null) ??
        (json ? readString(json.description) : null) ??
        "Payment completed.";
      return {
        state: "SUCCESS",
        resultDesc,
        receipt,
        amount,
        externalReference,
      };
    }

    if (
      normalized === "FAILED" ||
      normalized === "CANCELLED" ||
      normalized === "CANCELED"
    ) {
      return {
        state: "FAILED",
        resultDesc: provider.message ?? "Payment was not completed.",
      };
    }

    throw new PayHeroApiError(
      `PayHero transaction status returned an unexpected status: ${statusRaw}.`,
      {
        providerStatus: result.status,
        errorCode: "INVALID_RESPONSE",
        errorMessage: provider.message ?? undefined,
      },
    );
  }
}
