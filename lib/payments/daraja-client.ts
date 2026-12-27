import type { PaymentConfig } from "./config";
import { DarajaApiError, PaymentError } from "./errors";
import type {
  DarajaGateway,
  DarajaQueryResult,
  DarajaStkPushResponse,
  StkPushRequest,
} from "./types";
import {
  DARAJA_ACCOUNT_REF_MAX,
  DARAJA_TRANSACTION_DESC_MAX,
  buildDarajaPassword,
  formatDarajaTimestamp,
  truncateForDaraja,
} from "./validation";

type FetchLike = typeof fetch;

type HttpResult = {
  status: number;
  ok: boolean;
  json: unknown;
  text: string;
};

type DarajaClientConfig = Pick<
  PaymentConfig,
  | "baseUrl"
  | "consumerKey"
  | "consumerSecret"
  | "shortcode"
  | "passkey"
  | "callbackUrl"
  | "transactionType"
>;

type DarajaClientOptions = {
  fetchImpl?: FetchLike;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

const REQUEST_TIMEOUT_MS = 15_000;
const OAUTH_MAX_ATTEMPTS = 3;
const QUERY_MAX_ATTEMPTS = 3;
const BACKOFF_MS = [250, 500, 1_000];
const DEFAULT_TOKEN_TTL_SECONDS = 300;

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
    const fault = isRecord(json.fault) ? json.fault : null;
    const code =
      readScalarString(json.errorCode) ??
      readScalarString(json.error) ??
      (readScalarString(json.ResponseCode) &&
      readScalarString(json.ResponseCode) !== "0"
        ? readScalarString(json.ResponseCode)
        : null);
    const message =
      readString(json.errorMessage) ??
      readString(json.error_description) ??
      readString(json.ResponseDescription) ??
      (fault ? readString(fault.faultstring) : null) ??
      readString(json.message);
    return { code, message };
  }
  const trimmed = text.trim();
  return {
    code: null,
    message: trimmed.length > 0 ? trimmed.slice(0, 300) : null,
  };
}

function isPendingQueryError(
  code: string | null,
  message: string | null,
): boolean {
  if (code === "500.001.1001") {
    return true;
  }
  if (!message) {
    return false;
  }
  return /being processed|under processing|still.*process|in progress/i.test(
    message,
  );
}

function getBackoffDelay(attempt: number): number {
  return BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)];
}

export class DarajaClient implements DarajaGateway {
  private readonly config: DarajaClientConfig;
  private readonly fetchImpl: FetchLike;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  private token: { value: string; expiresAt: number } | null = null;
  private tokenPromise: Promise<string> | null = null;

  constructor(
    config: DarajaClientConfig,
    options: DarajaClientOptions = {},
  ) {
    this.config = config;
    this.fetchImpl =
      options.fetchImpl ??
      ((input, init) => fetch(input, init));
    this.now = options.now ?? Date.now;
    this.sleep =
      options.sleep ??
      ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  invalidateToken(): void {
    this.token = null;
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

  private tokenIsFresh(): boolean {
    return this.token !== null && this.now() < this.token.expiresAt;
  }

  private async getAccessToken(): Promise<string> {
    if (this.tokenIsFresh() && this.token) {
      return this.token.value;
    }
    if (!this.tokenPromise) {
      this.tokenPromise = this.fetchAccessToken().finally(() => {
        this.tokenPromise = null;
      });
    }
    return this.tokenPromise;
  }

  private async fetchAccessToken(): Promise<string> {
    const basic = Buffer.from(
      `${this.config.consumerKey}:${this.config.consumerSecret}`,
      "utf8",
    ).toString("base64");
    const url = `${this.config.baseUrl}/oauth/v1/generate?grant_type=client_credentials`;

    let lastError: PaymentError | null = null;

    for (let attempt = 0; attempt < OAUTH_MAX_ATTEMPTS; attempt += 1) {
      try {
        const result = await this.request(url, {
          method: "GET",
          headers: {
            Authorization: `Basic ${basic}`,
            Accept: "application/json",
          },
        });

        if (result.ok) {
          const json = isRecord(result.json) ? result.json : null;
          const accessToken = json ? readString(json.access_token) : null;
          if (!accessToken) {
            throw new DarajaApiError(
              "Daraja OAuth response did not include an access token.",
              {
                providerStatus: result.status,
                errorCode: "INVALID_RESPONSE",
              },
            );
          }

          const expiresRaw = json?.expires_in;
          const parsedTtl =
            typeof expiresRaw === "number"
              ? expiresRaw
              : Number.parseInt(String(expiresRaw ?? ""), 10);
          const ttlSeconds =
            Number.isFinite(parsedTtl) && parsedTtl > 0
              ? parsedTtl
              : DEFAULT_TOKEN_TTL_SECONDS;
          const ttlMs = ttlSeconds * 1_000;
          const refreshBufferMs = Math.min(60_000, ttlMs * 0.1);
          this.token = {
            value: accessToken,
            expiresAt: this.now() + Math.max(0, ttlMs - refreshBufferMs),
          };
          return accessToken;
        }

        const provider = extractProviderError(result.json, result.text);
        const retryable = result.status === 429 || result.status >= 500;
        const error = new DarajaApiError(
          `Daraja OAuth failed (HTTP ${result.status})${
            provider.message ? `: ${provider.message}` : ""
          }.`,
          {
            providerStatus: result.status,
            errorCode: provider.code ?? undefined,
            errorMessage: provider.message ?? undefined,
            retryable,
          },
        );
        if (!retryable) {
          this.token = null;
          throw error;
        }
        lastError = error;
      } catch (error) {
        if (error instanceof PaymentError) {
          if (!error.retryable) {
            throw error;
          }
          lastError = error;
        } else {
          const timedOut = isAbortError(error);
          lastError = new DarajaApiError(
            timedOut
              ? "Daraja OAuth request timed out."
              : "Could not reach Daraja OAuth.",
            {
              httpStatus: 504,
              errorCode: timedOut ? "TIMEOUT" : "NETWORK_ERROR",
              retryable: true,
            },
          );
        }
      }

      if (attempt < OAUTH_MAX_ATTEMPTS - 1) {
        await this.sleep(getBackoffDelay(attempt));
      }
    }

    throw (
      lastError ??
      new DarajaApiError("Daraja OAuth failed.", { httpStatus: 502 })
    );
  }

  async stkPush(input: StkPushRequest): Promise<DarajaStkPushResponse> {
    const url = `${this.config.baseUrl}/mpesa/stkpush/v1/processrequest`;
    let refreshedAfterUnauthorized = false;

    for (;;) {
      const token = await this.getAccessToken();
      const timestamp = formatDarajaTimestamp(this.now());
      const body = {
        BusinessShortCode: this.config.shortcode,
        Password: buildDarajaPassword(
          this.config.shortcode,
          this.config.passkey,
          timestamp,
        ),
        Timestamp: timestamp,
        TransactionType: this.config.transactionType,
        Amount: input.amount,
        PartyA: input.phone,
        PartyB: this.config.shortcode,
        PhoneNumber: input.phone,
        CallBackURL: this.config.callbackUrl,
        AccountReference: truncateForDaraja(
          input.accountRef,
          DARAJA_ACCOUNT_REF_MAX,
        ),
        TransactionDesc: truncateForDaraja(
          input.description,
          DARAJA_TRANSACTION_DESC_MAX,
        ),
      };

      let result: HttpResult;
      try {
        result = await this.request(url, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify(body),
        });
      } catch (error) {
        const timedOut = isAbortError(error);
        throw new DarajaApiError(
          timedOut
            ? "Daraja STK Push request timed out; no automatic retry was attempted."
            : "Could not reach Daraja STK Push; no automatic retry was attempted.",
          {
            httpStatus: 504,
            errorCode: timedOut ? "TIMEOUT" : "NETWORK_ERROR",
            retryable: true,
            ambiguous: true,
          },
        );
      }

      if (result.status === 401 && !refreshedAfterUnauthorized) {
        refreshedAfterUnauthorized = true;
        this.invalidateToken();
        continue;
      }

      return this.parseStkPushResponse(result);
    }
  }

  private parseStkPushResponse(result: HttpResult): DarajaStkPushResponse {
    const json = isRecord(result.json) ? result.json : null;
    const responseCode = json ? readScalarString(json.ResponseCode) : null;

    if (result.ok && responseCode === "0") {
      const merchantRequestId = json
        ? readString(json.MerchantRequestID)
        : null;
      const checkoutRequestId = json
        ? readString(json.CheckoutRequestID)
        : null;
      if (!merchantRequestId || !checkoutRequestId) {
        throw new DarajaApiError(
          "Daraja STK Push response was missing transaction identifiers.",
          {
            providerStatus: result.status,
            errorCode: "INVALID_RESPONSE",
          },
        );
      }
      return {
        merchantRequestId,
        checkoutRequestId,
        responseCode,
        responseDescription:
          (json ? readString(json.ResponseDescription) : null) ?? "",
        customerMessage:
          (json ? readString(json.CustomerMessage) : null) ?? "",
      };
    }

    const provider = extractProviderError(result.json, result.text);
    const ambiguous = result.status === 429 || result.status >= 500;
    const detail = provider.message ?? "Unexpected response from Daraja.";
    throw new DarajaApiError(
      `Daraja rejected the STK Push request (HTTP ${result.status}): ${detail}`,
      {
        providerStatus: result.status,
        httpStatus: 502,
        errorCode: provider.code ?? responseCode ?? undefined,
        errorMessage: provider.message ?? undefined,
        retryable: ambiguous,
        ambiguous,
      },
    );
  }

  async stkQuery(checkoutRequestId: string): Promise<DarajaQueryResult> {
    let lastError: PaymentError | null = null;

    for (let attempt = 0; attempt < QUERY_MAX_ATTEMPTS; attempt += 1) {
      try {
        return await this.queryOnce(checkoutRequestId);
      } catch (error) {
        const failure =
          error instanceof PaymentError
            ? error
            : new DarajaApiError(
                isAbortError(error)
                  ? "Daraja STK query timed out."
                  : "Could not reach Daraja STK query.",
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
      new DarajaApiError("Daraja STK query failed.", { httpStatus: 502 })
    );
  }

  private async queryOnce(
    checkoutRequestId: string,
  ): Promise<DarajaQueryResult> {
    const url = `${this.config.baseUrl}/mpesa/stkpushquery/v1/query`;
    let refreshedAfterUnauthorized = false;

    for (;;) {
      const token = await this.getAccessToken();
      const timestamp = formatDarajaTimestamp(this.now());
      const body = {
        BusinessShortCode: this.config.shortcode,
        Password: buildDarajaPassword(
          this.config.shortcode,
          this.config.passkey,
          timestamp,
        ),
        Timestamp: timestamp,
        CheckoutRequestID: checkoutRequestId,
      };

      let result: HttpResult;
      try {
        result = await this.request(url, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify(body),
        });
      } catch (error) {
        const timedOut = isAbortError(error);
        throw new DarajaApiError(
          timedOut
            ? "Daraja STK query timed out."
            : "Could not reach Daraja STK query.",
          {
            httpStatus: 504,
            errorCode: timedOut ? "TIMEOUT" : "NETWORK_ERROR",
            retryable: true,
          },
        );
      }

      if (result.status === 401 && !refreshedAfterUnauthorized) {
        refreshedAfterUnauthorized = true;
        this.invalidateToken();
        continue;
      }

      return this.parseQueryResponse(result);
    }
  }

  private parseQueryResponse(result: HttpResult): DarajaQueryResult {
    const json = isRecord(result.json) ? result.json : null;
    const provider = extractProviderError(result.json, result.text);

    const pendingMessage =
      provider.message ??
      (json ? readString(json.ResultDesc) : null) ??
      (json ? readString(json.ResponseDescription) : null);
    const explicitResultDesc = json ? readString(json.ResultDesc) : null;

    if (
      isPendingQueryError(provider.code, pendingMessage) ||
      (explicitResultDesc !== null &&
        isPendingQueryError(null, explicitResultDesc))
    ) {
      return { state: "PENDING" };
    }

    if (result.status === 429 || result.status >= 500) {
      throw new DarajaApiError(
        `Daraja STK query failed (HTTP ${result.status})${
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
      throw new DarajaApiError(
        `Daraja STK query failed (HTTP ${result.status})${
          provider.message ? `: ${provider.message}` : ""
        }.`,
        {
          providerStatus: result.status,
          errorCode: provider.code ?? undefined,
          errorMessage: provider.message ?? undefined,
        },
      );
    }

    const resultCodeRaw = json?.ResultCode;
    if (resultCodeRaw !== undefined && resultCodeRaw !== null) {
      const resultCode = Number(resultCodeRaw);
      if (!Number.isFinite(resultCode)) {
        throw new DarajaApiError(
          "Daraja STK query returned an invalid ResultCode.",
          {
            providerStatus: result.status,
            errorCode: "INVALID_RESPONSE",
          },
        );
      }
      const resultDesc =
        readString(json?.ResultDesc) ??
        readString(json?.ResponseDescription) ??
        "";
      const receipt =
        readString(json?.MpesaReceiptNumber) ??
        readString(json?.ReceiptNumber) ??
        readString(json?.mpesaReceiptNumber);

      if (resultCode === 0) {
        return { state: "SUCCESS", resultCode, resultDesc, receipt };
      }
      if (resultCode === 1032) {
        return { state: "CANCELLED", resultCode, resultDesc };
      }
      return { state: "FAILED", resultCode, resultDesc };
    }

    const responseCode = json ? readScalarString(json.ResponseCode) : null;
    if (responseCode !== null && responseCode !== "0") {
      return {
        state: "FAILED",
        resultCode: null,
        resultDesc:
          (json ? readString(json.ResponseDescription) : null) ??
          provider.message ??
          `Daraja STK query returned ResponseCode ${responseCode}.`,
      };
    }

    throw new DarajaApiError(
      `Daraja STK query returned an unexpected response${
        provider.message ? `: ${provider.message}` : ""
      }.`,
      {
        providerStatus: result.status,
        errorCode: provider.code ?? undefined,
        errorMessage: provider.message ?? undefined,
      },
    );
  }
}
