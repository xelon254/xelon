import "server-only";

import { ZetuPayConfigurationError } from "./errors";

const BASE_URL = "https://pay.zetupay.co.ke";

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new ZetuPayConfigurationError(name);
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function readNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export type ZetuPayPaymentStatus =
  | "PENDING"
  | "PROCESSING"
  | "SUCCESS"
  | "FAILED"
  | "CANCELLED"
  | "EXPIRED";

export type ZetuPayStkPushResult = {
  paymentKey: string;
  waveTransactionId?: string;
  checkoutRequestId?: string;
  status: string;
};

export type ZetuPayPayment = {
  paymentKey: string;
  waveTransactionId?: string;
  checkoutRequestId?: string;
  reference?: string;
  status: ZetuPayPaymentStatus | string;
  amount?: number;
  receiptNumber?: string;
  resultCode?: string | number;
  resultDesc?: string;
  raw: Record<string, unknown>;
};

const MPESA_FAILURE_MESSAGES: Record<string, string> = {
  "1": "Insufficient M-Pesa balance.",
  "1032": "You cancelled the M-Pesa prompt.",
  "1037": "The M-Pesa prompt timed out.",
  "1013": "The M-Pesa request timed out.",
  "1001": "Could not reach M-Pesa on this number. Try again.",
  "1025": "M-Pesa could not complete the request. Try again.",
  "2001": "Wrong M-Pesa PIN.",
  "9999": "M-Pesa could not complete the request. Try again.",
};

export function zetuPayFailureReason(payment: {
  resultCode?: string | number;
  resultDesc?: string;
}): string {
  const code =
    payment.resultCode === undefined ? "" : String(payment.resultCode);
  return (
    MPESA_FAILURE_MESSAGES[code] ??
    payment.resultDesc ??
    "Payment was not completed."
  );
}

function normalizeStatus(value: unknown): string {
  if (typeof value !== "string") return "UNKNOWN";
  return value.toUpperCase();
}

function parsePayment(value: unknown): ZetuPayPayment | null {
  if (!isRecord(value)) return null;
  const paymentKey = readString(value.paymentKey);
  if (!paymentKey) return null;
  const rawCode = value.resultCode;
  const resultCode =
    typeof rawCode === "string" || typeof rawCode === "number"
      ? rawCode
      : undefined;
  return {
    paymentKey,
    waveTransactionId: readString(value.waveTransactionId) ?? undefined,
    checkoutRequestId: readString(value.checkoutRequestId) ?? undefined,
    reference: readString(value.reference) ?? undefined,
    status: normalizeStatus(value.status),
    amount: readNumber(value.amount) ?? undefined,
    receiptNumber: readString(value.receiptNumber) ?? undefined,
    resultCode,
    resultDesc: readString(value.resultDesc) ?? undefined,
    raw: value,
  };
}

async function zetupayFetch(
  path: string,
  init: RequestInit & { timeoutMs?: number } = {},
): Promise<Record<string, unknown>> {
  const secretKey = required("ZETUPAY_SECRET_KEY");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), init.timeoutMs ?? 15000);
  try {
    const response = await fetch(`${BASE_URL}${path}`, {
      ...init,
      headers: {
        accept: "application/json",
        authorization: `Bearer ${secretKey}`,
        ...(init.body ? { "content-type": "application/json" } : {}),
        ...(init.headers ?? {}),
      },
      signal: controller.signal,
      cache: "no-store",
    });

    const text = await response.text();
    let body: unknown = null;
    if (text.length > 0) {
      try {
        body = JSON.parse(text);
      } catch {
        body = { message: text };
      }
    }

    if (!response.ok || (isRecord(body) && body.success === false)) {
      const message =
        (isRecord(body) &&
          (readString(body.message) || readString(body.error))) ||
        `ZetuPay request failed (${response.status})`;
      throw new Error(message);
    }

    if (!isRecord(body)) {
      throw new Error("ZetuPay returned an unexpected response.");
    }
    // Successful responses wrap the payment in { success: true, data: {...} }.
    return isRecord(body.data) ? body.data : body;
  } finally {
    clearTimeout(timeout);
  }
}

export async function initiateZetuPayStkPush(input: {
  amount: number;
  phoneNumber: string;
  reference: string;
  identifier?: string;
  idempotencyKey?: string;
}): Promise<ZetuPayStkPushResult> {
  const payload: Record<string, unknown> = {
    amount: Math.round(input.amount),
    phoneNumber: input.phoneNumber,
    reference: input.reference,
  };
  if (input.identifier) {
    payload.identifier = input.identifier;
  }

  const data = await zetupayFetch("/api/v1/payment/stk-push", {
    method: "POST",
    headers: input.idempotencyKey
      ? { "idempotency-key": input.idempotencyKey }
      : undefined,
    body: JSON.stringify(payload),
  });

  const payment = parsePayment(data);
  if (!payment) {
    throw new Error("ZetuPay did not return a paymentKey.");
  }
  return {
    paymentKey: payment.paymentKey,
    waveTransactionId: payment.waveTransactionId,
    checkoutRequestId: payment.checkoutRequestId,
    status: payment.status,
  };
}

export async function getZetuPayPayment(
  paymentKey: string,
): Promise<ZetuPayPayment | null> {
  const data = await zetupayFetch(
    `/api/v1/payment/stk-push/${encodeURIComponent(paymentKey)}`,
    { method: "GET" },
  );
  return parsePayment(data);
}

export function getZetuPayWebhookSecret(): string {
  // Payment webhooks are always signed with the wallet's live Secret Key,
  // even when requests authenticate with a test key (sk_test_...).
  const override = process.env.ZETUPAY_WEBHOOK_SECRET?.trim();
  if (override) return override;
  return required("ZETUPAY_SECRET_KEY");
}
