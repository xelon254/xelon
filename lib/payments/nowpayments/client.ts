import { NowPaymentsApiError } from "../errors";
import type { NowPaymentsConfig } from "./config";
import { decimalsEqual, normalizeDecimal } from "./decimal";
import type {
  CreateProviderPaymentInput,
  NowPaymentsGateway,
  ProviderPayment,
} from "./types";

const ERROR_CODE_PATTERN = /^[A-Za-z0-9_.-]{1,64}$/;
const PAYMENT_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

function parseTimestamp(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    const ms = value < 1e12 ? value * 1000 : value;
    const date = new Date(ms);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      const numeric = Number(trimmed);
      if (!Number.isFinite(numeric)) return null;
      const ms = numeric < 1e12 ? numeric * 1000 : numeric;
      const date = new Date(ms);
      return Number.isNaN(date.getTime()) ? null : date.toISOString();
    }
    const parsed = Date.parse(trimmed);
    return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
  }
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readErrorCode(body: unknown): string | undefined {
  if (!isRecord(body) || typeof body.code !== "string") {
    return undefined;
  }
  const code = body.code.trim();
  return ERROR_CODE_PATTERN.test(code) ? code : undefined;
}

export class NowPaymentsClient implements NowPaymentsGateway {
  private readonly config: NowPaymentsConfig;
  private readonly fetchImpl: typeof fetch;

  constructor(config: NowPaymentsConfig, fetchImpl: typeof fetch = fetch) {
    this.config = config;
    this.fetchImpl = fetchImpl;
  }

  async createPayment(
    input: CreateProviderPaymentInput,
  ): Promise<ProviderPayment> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.config.timeoutMs);
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.config.baseUrl}/payment`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "x-api-key": this.config.apiKey,
        },
        body: JSON.stringify({
          price_amount: Number(input.priceAmount),
          price_currency: input.priceCurrency,
          pay_currency: input.payCurrency,
          order_id: input.orderId,
          order_description: input.orderDescription,
          ipn_callback_url: input.ipnCallbackUrl,
        }),
        signal: controller.signal,
        cache: "no-store",
      });
    } catch {
      throw new NowPaymentsApiError(
        "Could not create a crypto deposit. Please try again.",
        { ambiguous: true, retryable: true },
      );
    } finally {
      clearTimeout(timer);
    }

    let rawBody = "";
    try {
      rawBody = await response.text();
    } catch {
      rawBody = "";
    }
    let parsed: unknown = null;
    if (rawBody.length > 0) {
      try {
        parsed = JSON.parse(rawBody);
      } catch {
        parsed = null;
      }
    }

    if (!response.ok) {
      const ambiguous = response.status >= 500;
      throw new NowPaymentsApiError(
        "Could not create a crypto deposit. Please try again.",
        {
          providerStatus: response.status,
          errorCode: readErrorCode(parsed),
          ambiguous,
          retryable: ambiguous || response.status === 429,
        },
      );
    }

    if (!isRecord(parsed)) {
      throw new NowPaymentsApiError(
        "Could not create a crypto deposit. Please try again.",
        { providerStatus: response.status, ambiguous: true },
      );
    }

    const paymentIdRaw = parsed.payment_id;
    const paymentId =
      typeof paymentIdRaw === "string" || typeof paymentIdRaw === "number"
        ? String(paymentIdRaw).trim()
        : "";
    const payAddress =
      typeof parsed.pay_address === "string" ? parsed.pay_address.trim() : "";
    const payAmount = normalizeDecimal(parsed.pay_amount);
    const payCurrency =
      typeof parsed.pay_currency === "string"
        ? parsed.pay_currency.trim().toLowerCase()
        : "";
    const paymentStatus =
      typeof parsed.payment_status === "string" &&
      parsed.payment_status.trim().length > 0
        ? parsed.payment_status.trim().toLowerCase().slice(0, 40)
        : "waiting";
    const priceAmount = normalizeDecimal(parsed.price_amount, 2);
    const priceCurrency =
      typeof parsed.price_currency === "string"
        ? parsed.price_currency.trim().toLowerCase()
        : null;
    const validUntil = parseTimestamp(parsed.valid_until);

    if (
      !PAYMENT_ID_PATTERN.test(paymentId) ||
      payAddress.length === 0 ||
      payAddress.length > 255 ||
      payAmount === null ||
      payAmount === "0" ||
      payCurrency !== input.payCurrency.toLowerCase() ||
      (priceAmount !== null && !decimalsEqual(priceAmount, input.priceAmount)) ||
      (priceCurrency !== null && priceCurrency !== input.priceCurrency)
    ) {
      throw new NowPaymentsApiError(
        "Could not create a crypto deposit. Please try again.",
        { providerStatus: response.status },
      );
    }

    return {
      paymentId,
      payAddress,
      payAmount,
      payCurrency,
      paymentStatus,
      validUntil,
      priceAmount,
      priceCurrency,
    };
  }
}
